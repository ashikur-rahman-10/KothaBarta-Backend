import mongoose from "mongoose";
import { verifyToken } from "./firebase.js";
import { Conversation, User } from "./models.js";

export class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

// Express 4-e async error dhorar jonno
export const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

export const isId = (id) => typeof id === "string" && mongoose.isValidObjectId(id);

export const requireToken = wrap(async (req, _res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer /, "");
    if (!token) throw new HttpError(401, "login_required");
    try {
        req.token = await verifyToken(token);
    } catch (err) {
        console.error("token verify failed:", err.message);
        throw new HttpError(401, "invalid_token");
    }
    next();
});

export const requireUser = wrap(async (req, _res, next) => {
    req.user = await User.findOne({ uid: req.token.uid });
    if (!req.user) throw new HttpError(401, "profile_missing");
    next();
});

export async function myConversation(id, user) {
    const conv = isId(id) && (await Conversation.findOne({ _id: id, members: user._id }));
    if (!conv) throw new HttpError(404, "chat_missing");
    return conv;
}

export async function memberUids(conv) {
    const users = await User.find({ _id: { $in: conv.members } }, "uid");
    return users.map((u) => u.uid);
}

export const PUBLIC = "name username photoURL about";

export const isFriend = (user, otherId) => user.friends.some((id) => id.equals(otherId));

// ami jader block korechi + jara amake block koreche
export async function blockedIds(user) {
    const by = await User.find({ blocked: user._id }, "_id");
    return new Set([...user.blocked, ...by.map((u) => u._id)].map(String));
}

// one-to-one chat-e friend na hole, ba block thakle, message jay na
export function canSend(conv, user, blocked) {
    if (conv.isGroup) return true;
    const other = conv.members.find((m) => !(m._id || m).equals(user._id));
    if (!other) return false;
    const id = other._id || other;
    return isFriend(user, id) && !blocked.has(String(id));
}
