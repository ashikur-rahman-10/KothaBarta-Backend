import { Router } from "express";
import { notify } from "./firebase.js";
import { uploadImage } from "./imgbb.js";
import { HttpError, isId, memberUids, myConversation, requireToken, requireUser, wrap } from "./helpers.js";
import { Conversation, Message, User } from "./models.js";

const router = Router();
const PUBLIC = "name photoURL";

const populateMessage = [
    { path: "sender", select: PUBLIC },
    { path: "replyTo", select: "text image sender", populate: { path: "sender", select: PUBLIC } },
];

router.use(requireToken);

// login-er por profile toiri/update
router.post(
    "/users/me",
    wrap(async (req, res) => {
        const { uid, email, name, picture } = req.token;
        if (!email) throw new HttpError(400, "Email required");
        const given = String(req.body?.name || "").trim().slice(0, 60);
        const fallback = String(name || email.split("@")[0]).slice(0, 60);
        const update = {
            $set: { email: email.toLowerCase(), ...(given && { name: given }) },
            $setOnInsert: { photoURL: picture || "", ...(!given && { name: fallback }) },
        };
        const save = () => User.findOneAndUpdate({ uid }, update, { upsert: true, new: true });
        // eksathe duita request ashle duplicate key hote pare, tai ekbar retry
        const user = await save().catch((err) => (err.code === 11000 ? save() : Promise.reject(err)));
        res.json(user);
    })
);

router.use(requireUser);

// name-er ongsho, ba puro email diye search
router.get(
    "/users/search",
    wrap(async (req, res) => {
        const q = String(req.query.q || "").trim().slice(0, 60);
        if (q.length < 2) return res.json([]);
        const safe = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const users = await User.find(
            { _id: { $ne: req.user._id }, $or: [{ name: new RegExp(safe, "i") }, { email: q.toLowerCase() }] },
            PUBLIC
        ).limit(20);
        res.json(users);
    })
);

router.get(
    "/conversations",
    wrap(async (req, res) => {
        const list = await Conversation.find({ members: req.user._id })
            .sort({ lastMessageAt: -1 })
            .populate("members", PUBLIC);
        res.json(list);
    })
);

router.post(
    "/conversations/direct",
    wrap(async (req, res) => {
        const { userId } = req.body;
        const other = isId(userId) && (await User.findById(userId));
        if (!other || other._id.equals(req.user._id)) throw new HttpError(400, "Invalid user");
        const directKey = [String(req.user._id), String(other._id)].sort().join(":");
        const conv = await Conversation.findOneAndUpdate(
            { directKey },
            { $setOnInsert: { members: [req.user._id, other._id] } },
            { upsert: true, new: true }
        ).populate("members", PUBLIC);
        await notify([req.user.uid, other.uid]);
        res.json(conv);
    })
);

async function validUserIds(ids) {
    const list = Array.isArray(ids) ? ids.filter(isId) : [];
    const users = await User.find({ _id: { $in: list } }, "_id");
    return users.map((u) => u._id);
}

router.post(
    "/conversations/group",
    wrap(async (req, res) => {
        const name = String(req.body.name || "").trim().slice(0, 60);
        const others = (await validUserIds(req.body.memberIds)).filter((id) => !id.equals(req.user._id));
        if (!name || others.length < 2) throw new HttpError(400, "Group name ar onnoto 2 jon member lagbe");
        const conv = await Conversation.create({
            isGroup: true,
            name,
            admin: req.user._id,
            members: [req.user._id, ...others],
        });
        await notify(await memberUids(conv));
        res.status(201).json(await conv.populate("members", PUBLIC));
    })
);

// shudhu admin member add korte parbe
router.post(
    "/conversations/:id/members",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        if (!conv.isGroup || !conv.admin?.equals(req.user._id)) throw new HttpError(403, "Admin only");
        const ids = await validUserIds(req.body.memberIds);
        const updated = await Conversation.findByIdAndUpdate(
            conv._id,
            { $addToSet: { members: { $each: ids } } },
            { new: true }
        );
        await notify(await memberUids(updated));
        res.json(await updated.populate("members", PUBLIC));
    })
);

router.post(
    "/conversations/:id/leave",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        if (!conv.isGroup) throw new HttpError(400, "Not a group");
        const uids = await memberUids(conv);
        conv.members.pull(req.user._id);
        if (conv.admin?.equals(req.user._id)) conv.admin = conv.members[0];
        await conv.save();
        await notify(uids);
        res.json({ ok: true });
    })
);

router.get(
    "/conversations/:id/messages",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        const { before } = req.query;
        const filter = { conversation: conv._id, ...(isId(before) && { _id: { $lt: before } }) };
        const messages = await Message.find(filter).sort({ _id: -1 }).limit(30).populate(populateMessage);
        res.json(messages.reverse());
    })
);

async function postMessage(conv, user, fields) {
    const message = await Message.create({ ...fields, conversation: conv._id, sender: user._id });
    conv.lastMessage = message.text.slice(0, 80) || "📷 Photo";
    conv.lastMessageAt = message.createdAt;
    await conv.save();
    await notify(await memberUids(conv));
    return message.populate(populateMessage);
}

router.post(
    "/conversations/:id/messages",
    wrap(async (req, res) => {
        const conv = await myConversation(req.params.id, req.user);
        const { imageData, replyTo } = req.body;
        const text = String(req.body.text || "").trim();
        if (!text && !imageData) throw new HttpError(400, "Empty message");
        if (text.length > 4000) throw new HttpError(400, "Message too long");
        if (replyTo && !(isId(replyTo) && (await Message.exists({ _id: replyTo, conversation: conv._id })))) {
            throw new HttpError(400, "Invalid reply");
        }
        const image = imageData ? await uploadImage(String(imageData)) : "";
        res.status(201).json(await postMessage(conv, req.user, { text, image, replyTo: replyTo || undefined }));
    })
);

router.post(
    "/messages/:id/forward",
    wrap(async (req, res) => {
        const source = isId(req.params.id) && (await Message.findById(req.params.id));
        if (!source) throw new HttpError(404, "Message not found");
        // source chat-eo member hote hobe, na hole onner message forward kora jeto
        await myConversation(String(source.conversation), req.user);
        const target = await myConversation(req.body.conversationId, req.user);
        const { text, image } = source;
        res.status(201).json(await postMessage(target, req.user, { text, image, forwarded: true }));
    })
);

export default router;
