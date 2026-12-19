import { Router } from "express";
import { notify } from "../firebase.js";
import { blockedIds, canSend, HttpError, isFriend, isId, memberUids, myConversation, PUBLIC, wrap } from "../helpers.js";
import { uploadImage } from "../imgbb.js";
import { CHAT_THEMES, ChatState, Conversation, Message, User } from "../models.js";
import { pairKey } from "../validate.js";
import { postMessage, populateMessage } from "../messageService.js";

const router = Router();
const ONLINE_MS = 45_000;
const TYPING_MS = 6_000;

const setState = (conv, user, update) =>
    ChatState.findOneAndUpdate({ conversation: conv._id, user: user._id }, update, { upsert: true, new: true });

router.get(
    "/",
    wrap(async (req, res) => {
        const me = req.user._id;
        const now = Date.now();
        // ei request-i "ami online" signal
        if (!req.user.lastSeen || now - req.user.lastSeen > 15_000) {
            await User.updateOne({ _id: me }, { lastSeen: new Date(now) });
        }

        const convs = await Conversation.find({ members: me })
            .sort({ lastMessageAt: -1 })
            .populate("members", `${PUBLIC} lastSeen`)
            .populate("lastMsg", "text image unsent sender createdAt deletedFor");
        const states = await ChatState.find({ conversation: { $in: convs.map((c) => c._id) } }).lean();

        const blocked = await blockedIds(req.user);

        const list = await Promise.all(
            convs.map(async (conv) => {
                const mine = states.find((s) => String(s.conversation) === conv.id && String(s.user) === String(me)) || {};
                if (mine.deleted && !(conv.lastMessageAt > mine.clearedAt)) return null;

                const others = states.filter((s) => String(s.conversation) === conv.id && String(s.user) !== String(me));
                const since = new Date(Math.max(mine.readAt || 0, mine.clearedAt || 0));
                const unread =
                    conv.lastMsg && conv.lastMessageAt > since
                        ? await Message.countDocuments({
                              conversation: conv._id,
                              sender: { $ne: me },
                              createdAt: { $gt: since },
                              deletedFor: { $ne: me },
                              unsent: false,
                          })
                        : 0;

                const last = conv.lastMsg;
                const visible =
                    last &&
                    !(mine.clearedAt >= last.createdAt) &&
                    !last.deletedFor.some((id) => id.equals(me));
                // lekha client-e translate hoy, tai shudhu type pathano
                let previewType = "";
                if (visible) previewType = last.unsent ? "unsent" : last.text ? "text" : "photo";
                const preview = previewType === "text" ? last.text.slice(0, 80) : "";

                // readBy: ke koto porjonto poreche (blue tick-er jonno)
                const readBy = {};
                others.forEach((s) => (readBy[s.user] = s.readAt));

                return {
                    _id: conv._id,
                    isGroup: conv.isGroup,
                    name: conv.name,
                    admin: conv.admin,
                    members: conv.members.map((m) => ({
                        _id: m._id,
                        name: m.name,
                        nickname: conv.nicknames?.get(String(m._id)) || "",
                        username: m.username,
                        photoURL: m.photoURL,
                        about: m.about,
                        // online status shudhu friend-ra dekhbe
                        blockedByMe: req.user.blocked.some((id) => id.equals(m._id)),
                        ...(isFriend(req.user, m._id) && !blocked.has(String(m._id)) && {
                            lastSeen: m.lastSeen,
                            online: now - m.lastSeen < ONLINE_MS,
                        }),
                    })),
                    canSend: canSend(conv, req.user, blocked),
                    preview,
                    previewType,
                    theme: mine.theme || "default",
                    lastMessageAt: conv.lastMessageAt,
                    lastFromMe: Boolean(visible && last.sender.equals(me)),
                    unread,
                    readBy,
                    typing: others
                        .filter((s) => now - s.typingAt < TYPING_MS && !blocked.has(String(s.user)))
                        .map((s) => s.user),
                    archived: Boolean(mine.archived),
                    hidden: Boolean(mine.hidden),
                    pinned: Boolean(mine.pinned),
                };
            })
        );
        res.json(list.filter(Boolean));
    })
);

router.post(
    "/direct",
    wrap(async (req, res) => {
        const { userId } = req.body;
        const other = isId(userId) && (await User.findById(userId));
        if (!other || !isFriend(req.user, other._id)) throw new HttpError(403, "need_friend");
        const directKey = pairKey(req.user._id, other._id);
        const conv = await Conversation.findOneAndUpdate(
            { directKey },
            { $setOnInsert: { members: [req.user._id, other._id] } },
            { upsert: true, new: true }
        );
        await setState(conv, req.user, { deleted: false, hidden: false, archived: false });
        res.json({ _id: conv._id });
    })
);

// group-e shudhu nijer friend-der add kora jay
async function friendIds(ids, user) {
    const blocked = await blockedIds(user);
    return (Array.isArray(ids) ? ids : []).filter((id) => isId(id) && isFriend(user, id) && !blocked.has(id));
}

router.post(
    "/group",
    wrap(async (req, res) => {
        const name = String(req.body.name || "").trim().slice(0, 60);
        const others = [...new Set(await friendIds(req.body.memberIds, req.user))];
        if (!name || others.length < 2) throw new HttpError(400, "group_invalid");
        const conv = await Conversation.create({
            isGroup: true,
            name,
            admin: req.user._id,
            members: [req.user._id, ...others],
        });
        await notify(await memberUids(conv));
        res.status(201).json({ _id: conv._id });
    })
);

router.post(
    "/:id/members",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        if (!conv.isGroup || !conv.admin?.equals(req.user._id)) throw new HttpError(403, "admin_only");
        const ids = await friendIds(req.body.memberIds, req.user);
        const updated = await Conversation.findByIdAndUpdate(
            conv._id,
            { $addToSet: { members: { $each: ids } } },
            { new: true }
        );
        await notify(await memberUids(updated));
        res.json({ _id: conv._id });
    })
);

router.post(
    "/:id/leave",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        if (!conv.isGroup) throw new HttpError(400, "not_group");
        const uids = await memberUids(conv);
        conv.members.pull(req.user._id);
        if (conv.admin?.equals(req.user._id)) conv.admin = conv.members[0];
        await conv.save();
        await ChatState.deleteOne({ conversation: conv._id, user: req.user._id });
        await notify(uids);
        res.json({ ok: true });
    })
);

// archive / hide / pin
router.patch(
    "/:id/state",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        const update = {};
        for (const key of ["archived", "hidden", "pinned"]) {
            if (typeof req.body[key] === "boolean") update[key] = req.body[key];
        }
        if (CHAT_THEMES.includes(req.body.theme)) update.theme = req.body.theme;
        await setState(conv, req.user, update);
        await notify([req.user.uid]);
        res.json({ ok: true });
    })
);

// Messenger-er moto: chat-er je kono member nickname dite pare
router.put(
    "/:id/nickname",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        if (!canSend(conv, req.user, await blockedIds(req.user))) throw new HttpError(403, "cannot_send");
        const { userId } = req.body;
        if (!isId(userId) || !conv.members.some((id) => id.equals(userId))) throw new HttpError(400, "invalid_user");
        const nickname = String(req.body.nickname || "").trim().slice(0, 40);
        const key = `nicknames.${userId}`;
        await Conversation.updateOne({ _id: conv._id }, nickname ? { $set: { [key]: nickname } } : { $unset: { [key]: 1 } });
        await notify(await memberUids(conv));
        res.json({ ok: true });
    })
);

// chat delete: shudhu nijer kach theke
router.delete(
    "/:id",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        const now = new Date();
        await setState(conv, req.user, {
            deleted: true,
            clearedAt: now,
            readAt: now,
            archived: false,
            hidden: false,
            pinned: false,
        });
        await notify([req.user.uid]);
        res.json({ ok: true });
    })
);

router.post(
    "/:id/read",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        await setState(conv, req.user, { readAt: new Date() });
        await notify(await memberUids(conv));
        res.json({ ok: true });
    })
);

router.post(
    "/:id/typing",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        if (!canSend(conv, req.user, await blockedIds(req.user))) return res.json({ ok: false });
        await setState(conv, req.user, { typingAt: new Date() });
        const uids = await memberUids(conv);
        await notify(uids.filter((uid) => uid !== req.user.uid));
        res.json({ ok: true });
    })
);

router.get(
    "/:id/messages",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 500);
        const state = await ChatState.findOne({ conversation: conv._id, user: req.user._id });
        const filter = {
            conversation: conv._id,
            deletedFor: { $ne: req.user._id },
            ...(state?.clearedAt && { createdAt: { $gt: state.clearedAt } }),
        };
        const found = await Message.find(filter).sort({ _id: -1 }).limit(limit + 1).populate(populateMessage);
        res.json({ hasMore: found.length > limit, messages: found.slice(0, limit).reverse() });
    })
);

router.post(
    "/:id/messages",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        if (!canSend(conv, req.user, await blockedIds(req.user))) throw new HttpError(403, "cannot_send");
        const { imageData, replyTo } = req.body;
        const text = String(req.body.text || "").trim();
        if (!text && !imageData) throw new HttpError(400, "empty_message");
        if (text.length > 4000) throw new HttpError(400, "message_too_long");
        if (replyTo && !(isId(replyTo) && (await Message.exists({ _id: replyTo, conversation: conv._id })))) {
            throw new HttpError(400, "invalid_reply");
        }
        const clientId = String(req.body.clientId || "").slice(0, 40);
        // Vercel theke Render-e abar pathale duplicate message na hoy (duita server-i ek database)
        if (clientId) {
            const done = await Message.findOne({ conversation: conv._id, sender: req.user._id, clientId }).populate(populateMessage);
            if (done) return res.status(200).json(done);
        }
        const img = imageData ? await uploadImage(String(imageData)) : null;
        res.status(201).json(
            await postMessage(conv, req.user, {
                text,
                image: img?.url || "",
                imageThumb: img?.thumb || "",
                imageW: img?.width,
                imageH: img?.height,
                clientId,
                replyTo: replyTo || undefined,
            })
        );
    })
);

export default router;
