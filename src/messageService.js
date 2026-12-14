import { notify } from "./firebase.js";
import { memberUids, PUBLIC } from "./helpers.js";
import { ChatState, Message } from "./models.js";

export const populateMessage = [
    { path: "sender", select: PUBLIC },
    { path: "replyTo", select: "text image unsent sender", populate: { path: "sender", select: PUBLIC } },
];

export async function postMessage(conv, user, fields) {
    const message = await Message.create({ ...fields, conversation: conv._id, sender: user._id });
    conv.lastMsg = message._id;
    conv.lastMessageAt = message.createdAt;
    await conv.save();
    await ChatState.updateOne(
        { conversation: conv._id, user: user._id },
        { readAt: message.createdAt, $unset: { typingAt: 1 } },
        { upsert: true }
    );
    await notify(await memberUids(conv));
    return message.populate(populateMessage);
}
