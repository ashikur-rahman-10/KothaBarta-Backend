import mongoose from "mongoose";

const { Schema, model, models } = mongoose;
export const CHAT_THEMES = ["default", "ocean", "sunset", "forest", "lavender", "rose"];
const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name });

const userSchema = new Schema(
    {
        uid: { type: String, required: true, unique: true },
        name: { type: String, required: true, maxlength: 60 },
        // sparse: field na thakle unique check hoy na
        username: { type: String, unique: true, sparse: true },
        phone: { type: String, unique: true, sparse: true },
        email: { type: String, required: true, lowercase: true, index: true },
        photoURL: { type: String, default: "" },
        about: { type: String, default: "", maxlength: 140 },
        friends: [ref("User")],
        blocked: [ref("User")],
        lastSeen: Date,
    },
    { timestamps: true }
);

const friendRequestSchema = new Schema(
    {
        from: { ...ref("User"), required: true },
        to: { ...ref("User"), required: true, index: true },
        pairKey: { type: String, unique: true }, // duijoner majhe ekta-i request
    },
    { timestamps: true }
);

const conversationSchema = new Schema(
    {
        isGroup: { type: Boolean, default: false },
        name: { type: String, maxlength: 60 },
        members: [ref("User")],
        admin: ref("User"),
        directKey: { type: String, unique: true, sparse: true },
        nicknames: { type: Map, of: String, default: {} }, // userId -> nickname (sobai dekhe)
        lastMsg: ref("Message"),
        lastMessageAt: { type: Date, default: Date.now },
    },
    { timestamps: true }
);
conversationSchema.index({ members: 1, lastMessageAt: -1 });

// ek user-er kache ekta chat-er obostha (onno member-der upor probhab nei)
const chatStateSchema = new Schema({
    conversation: ref("Conversation"),
    user: ref("User"),
    archived: { type: Boolean, default: false },
    hidden: { type: Boolean, default: false },
    pinned: { type: Boolean, default: false },
    theme: { type: String, enum: CHAT_THEMES, default: "default" },
    deleted: { type: Boolean, default: false },
    clearedAt: Date,
    readAt: Date,
    typingAt: Date,
});
chatStateSchema.index({ conversation: 1, user: 1 }, { unique: true });

const messageSchema = new Schema(
    {
        conversation: { ...ref("Conversation"), required: true },
        sender: { ...ref("User"), required: true },
        text: { type: String, default: "", maxlength: 4000 },
        image: { type: String, default: "" }, // ImgBB URL (full)
        imageThumb: { type: String, default: "" }, // ImgBB medium URL
        imageW: Number,
        imageH: Number,
        clientId: { type: String, default: "" }, // pathanor somoy client-er dewa id, duplicate dekhano thamate
        replyTo: ref("Message"),
        forwarded: { type: Boolean, default: false },
        unsent: { type: Boolean, default: false },
        deletedFor: [ref("User")],
    },
    { timestamps: true }
);
messageSchema.index({ conversation: 1, _id: -1 });
messageSchema.set("toJSON", {
    transform: (_doc, ret) => {
        delete ret.deletedFor;
        return ret;
    },
});

export const User = models.User || model("User", userSchema);
export const FriendRequest = models.FriendRequest || model("FriendRequest", friendRequestSchema);
export const Conversation = models.Conversation || model("Conversation", conversationSchema);
export const ChatState = models.ChatState || model("ChatState", chatStateSchema);
export const Message = models.Message || model("Message", messageSchema);
