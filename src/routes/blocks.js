import { Router } from "express";
import { notify } from "../firebase.js";
import { HttpError, isId, wrap } from "../helpers.js";
import { FriendRequest, User } from "../models.js";
import { pairKey } from "../validate.js";

const router = Router();

router.post(
    "/:userId",
    wrap(async (req, res) => {
        const other = isId(req.params.userId) && (await User.findById(req.params.userId));
        if (!other || other._id.equals(req.user._id)) throw new HttpError(400, "invalid_user");
        await User.updateOne({ _id: req.user._id }, { $addToSet: { blocked: other._id } });
        await FriendRequest.deleteMany({ pairKey: pairKey(req.user._id, other._id) });
        await notify([req.user.uid, other.uid]);
        res.json({ ok: true });
    })
);

router.delete(
    "/:userId",
    wrap(async (req, res) => {
        const other = isId(req.params.userId) && (await User.findById(req.params.userId));
        if (!other) throw new HttpError(404, "user_missing");
        await User.updateOne({ _id: req.user._id }, { $pull: { blocked: other._id } });
        await notify([req.user.uid, other.uid]);
        res.json({ ok: true });
    })
);

export default router;
