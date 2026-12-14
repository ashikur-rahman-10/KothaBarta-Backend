import { Router } from "express";
import { notify } from "../firebase.js";
import { blockedIds, HttpError, isFriend, isId, PUBLIC, wrap } from "../helpers.js";
import { FriendRequest, User } from "../models.js";
import { pairKey } from "../validate.js";

const router = Router();

router.get(
    "/",
    wrap(async (req, res) => {
        const me = req.user._id;
        const [friends, incoming, outgoing, blocked] = await Promise.all([
            User.find({ _id: { $in: req.user.friends } }, PUBLIC).sort({ name: 1 }),
            FriendRequest.find({ to: me }).sort({ createdAt: -1 }).populate("from", PUBLIC),
            FriendRequest.find({ from: me }).sort({ createdAt: -1 }).populate("to", PUBLIC),
            User.find({ _id: { $in: req.user.blocked } }, PUBLIC).sort({ name: 1 }),
        ]);
        res.json({ friends, incoming, outgoing, blocked });
    })
);

async function becomeFriends(a, b) {
    await Promise.all([
        User.updateOne({ _id: a }, { $addToSet: { friends: b } }),
        User.updateOne({ _id: b }, { $addToSet: { friends: a } }),
    ]);
    await FriendRequest.deleteMany({ pairKey: pairKey(a, b) });
}

router.post(
    "/requests",
    wrap(async (req, res) => {
        const { userId } = req.body;
        const other = isId(userId) && (await User.findById(userId));
        if (!other || other._id.equals(req.user._id)) throw new HttpError(400, "invalid_user");
        if ((await blockedIds(req.user)).has(other.id)) throw new HttpError(403, "cannot_request");
        if (isFriend(req.user, other._id)) throw new HttpError(409, "already_friend");

        const key = pairKey(req.user._id, other._id);
        const existing = await FriendRequest.findOne({ pairKey: key });
        if (existing?.from.equals(other._id)) {
            // she age-i request pathiyeche, tai sorasori friend
            await becomeFriends(req.user._id, other._id);
        } else if (!existing) {
            await FriendRequest.create({ from: req.user._id, to: other._id, pairKey: key });
        }
        await notify([req.user.uid, other.uid]);
        res.json({ ok: true });
    })
);

router.post(
    "/requests/:id/accept",
    wrap(async (req, res) => {
        const request = isId(req.params.id) && (await FriendRequest.findOne({ _id: req.params.id, to: req.user._id }));
        if (!request) throw new HttpError(404, "request_missing");
        const other = await User.findById(request.from);
        await becomeFriends(request.from, request.to);
        await notify([req.user.uid, other?.uid].filter(Boolean));
        res.json({ ok: true });
    })
);

// reject (je peyeche) ba cancel (je pathiyeche)
router.delete(
    "/requests/:id",
    wrap(async (req, res) => {
        const mine = [{ from: req.user._id }, { to: req.user._id }];
        const request = isId(req.params.id) && (await FriendRequest.findOneAndDelete({ _id: req.params.id, $or: mine }));
        if (!request) throw new HttpError(404, "request_missing");
        const users = await User.find({ _id: { $in: [request.from, request.to] } }, "uid");
        await notify(users.map((u) => u.uid));
        res.json({ ok: true });
    })
);

router.delete(
    "/:userId",
    wrap(async (req, res) => {
        const other = isId(req.params.userId) && (await User.findById(req.params.userId));
        if (!other) throw new HttpError(404, "user_missing");
        await Promise.all([
            User.updateOne({ _id: req.user._id }, { $pull: { friends: other._id } }),
            User.updateOne({ _id: other._id }, { $pull: { friends: req.user._id } }),
        ]);
        await notify([req.user.uid, other.uid]);
        res.json({ ok: true });
    })
);

export default router;
