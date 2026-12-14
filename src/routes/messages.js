import { Router } from "express";
import { notify } from "../firebase.js";
import { blockedIds, canSend, HttpError, isId, memberUids, myConversation, wrap } from "../helpers.js";
import { postMessage } from "../messageService.js";
import { ChatState, Message } from "../models.js";

const router = Router();

// message ar tar chat, shudhu member hole
async function myMessage(id, user) {
    const message = isId(id) && (await Message.findById(id));
    if (!message) throw new HttpError(404, "message_missing");
    const conv = await myConversation(String(message.conversation), user);
    return { message, conv };
}

// message ta ei user-er kache ekhono dekha jay kina
async function ensureVisible(message, user) {
    const state = await ChatState.findOne({ conversation: message.conversation, user: user._id });
    const gone =
        message.unsent || message.deletedFor.some((id) => id.equals(user._id)) || state?.clearedAt >= message.createdAt;
    if (gone) throw new HttpError(404, "message_missing");
}

// browser theke ImgBB-te CORS atkale ei route diye download hoy
router.get(
    "/:id/download",
    wrap(async (req, res) => {
        const { message } = await myMessage(req.params.id, req.user);
        await ensureVisible(message, req.user);
        let url;
        try {
            url = new URL(message.image);
        } catch {
            throw new HttpError(404, "message_missing");
        }
        if (url.protocol !== "https:" || !url.hostname.endsWith(".ibb.co")) throw new HttpError(404, "message_missing");
        const upstream = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Mozilla/5.0 KothaBarta", Accept: "image/*" } }).catch(() => null);
        if (!upstream?.ok) throw new HttpError(502, "download_failed");
        const type = upstream.headers.get("content-type") || "image/jpeg";
        if (!type.startsWith("image/")) throw new HttpError(502, "download_failed");
        res.set({ "Content-Type": type, "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff" });
        res.send(Buffer.from(await upstream.arrayBuffer()));
    })
);

router.post(
    "/:id/forward",
    wrap(async (req, res) => {
        const { message } = await myMessage(req.params.id, req.user);
        await ensureVisible(message, req.user);

        const target = await myConversation(req.body.conversationId, req.user);
        if (!canSend(target, req.user, await blockedIds(req.user))) throw new HttpError(403, "cannot_send");
        const { text, image, imageThumb, imageW, imageH } = message;
        res.status(201).json(await postMessage(target, req.user, { text, image, imageThumb, imageW, imageH, forwarded: true }));
    })
);

// sobar kach theke sorano: shudhu nijer message
router.post(
    "/:id/unsend",
    wrap(async (req, res) => {
        const { message, conv } = await myMessage(req.params.id, req.user);
        if (!message.sender.equals(req.user._id)) throw new HttpError(403, "own_message_only");
        await Message.updateOne({ _id: message._id }, { unsent: true, text: "", image: "", imageThumb: "", forwarded: false });
        await notify(await memberUids(conv));
        res.json({ ok: true });
    })
);

// shudhu nijer kach theke delete
router.delete(
    "/:id",
    wrap(async (req, res) => {
        const { message } = await myMessage(req.params.id, req.user);
        await Message.updateOne({ _id: message._id }, { $addToSet: { deletedFor: req.user._id } });
        await notify([req.user.uid]);
        res.json({ ok: true });
    })
);

export default router;
