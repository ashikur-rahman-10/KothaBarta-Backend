import { randomBytes } from "node:crypto";
import { Router } from "express";
import { blockedIds, HttpError, PUBLIC, requireUser, wrap } from "../helpers.js";
import { uploadImage } from "../imgbb.js";
import { FriendRequest, User } from "../models.js";
import { normalizePhone, USERNAME_RE, usernameBase } from "../validate.js";

const router = Router();

// login-er por profile toiri/update (requireUser-er age)
router.post(
    "/me",
    wrap(async (req, res) => {
        const { uid, email, name, picture } = req.token;
        if (!email) throw new HttpError(400, "email_required");
        const given = String(req.body?.name || "").trim().slice(0, 60);
        const fallback = String(name || email.split("@")[0]).slice(0, 60);
        const update = {
            $set: { email: email.toLowerCase(), ...(given && { name: given }) },
            $setOnInsert: { photoURL: picture || "", ...(!given && { name: fallback }) },
        };
        const save = () => User.findOneAndUpdate({ uid }, update, { upsert: true, new: true });
        let user = await save().catch((err) => (err.code === 11000 ? save() : Promise.reject(err)));

        // username na thakle ekta nije theke dewa hoy
        for (let i = 0; i < 3 && !user.username; i++) {
            const username = `${usernameBase(email)}_${randomBytes(2).toString("hex")}`;
            try {
                await User.updateOne({ _id: user._id, username: { $exists: false } }, { username });
                user = await User.findById(user._id);
            } catch (err) {
                if (err.code !== 11000) throw err;
            }
        }
        res.json(user);
    })
);

router.use(requireUser);

router.patch(
    "/me",
    wrap(async (req, res) => {
        const { name, username, phone, about } = req.body;
        const $set = {};
        const $unset = {};
        if (name !== undefined) {
            $set.name = String(name).trim().slice(0, 60);
            if (!$set.name) throw new HttpError(400, "name_required");
        }
        if (about !== undefined) $set.about = String(about).trim().slice(0, 140);
        if (username !== undefined) {
            $set.username = String(username).trim().toLowerCase();
            if (!USERNAME_RE.test($set.username)) {
                throw new HttpError(400, "username_invalid");
            }
        }
        if (phone !== undefined) {
            if (!String(phone).trim()) $unset.phone = 1;
            else {
                $set.phone = normalizePhone(phone);
                if (!$set.phone) throw new HttpError(400, "phone_invalid");
            }
        }
        try {
            const user = await User.findByIdAndUpdate(req.user._id, { $set, $unset }, { new: true });
            res.json(user);
        } catch (err) {
            if (err.code === 11000) throw new HttpError(409, "taken");
            throw err;
        }
    })
);

router.put(
    "/me/photo",
    wrap(async (req, res) => {
        const { imageData } = req.body;
        const photoURL = imageData ? (await uploadImage(String(imageData))).url : "";
        res.json(await User.findByIdAndUpdate(req.user._id, { photoURL }, { new: true }));
    })
);

// naam/username-er ongsho, ba puro username / email / phone
router.get(
    "/search",
    wrap(async (req, res) => {
        const q = String(req.query.q || "").trim().slice(0, 60);
        if (q.length < 2) return res.json([]);
        const plain = q.toLowerCase().replace(/^@/, "");
        const safe = plain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const or = [{ name: new RegExp(safe, "i") }, { username: new RegExp(`^${safe}`) }, { email: plain }];
        const phone = normalizePhone(q);
        if (phone) or.push({ phone });

        // block-er somporko thakle search-e ashbe na (nijer block list Settings-e)
        const hidden = [req.user._id, ...(await blockedIds(req.user))];
        const users = await User.find({ _id: { $nin: hidden }, $or: or }, PUBLIC).limit(20).lean();
        const requests = await FriendRequest.find({ $or: [{ from: req.user._id }, { to: req.user._id }] }).lean();

        res.json(
            users.map((u) => {
                const id = String(u._id);
                const sent = requests.find((r) => String(r.to) === id);
                const got = requests.find((r) => String(r.from) === id);
                let status = "none";
                if (req.user.friends.some((f) => String(f) === id)) status = "friend";
                else if (sent) status = "sent";
                else if (got) status = "received";
                return { ...u, status, requestId: (sent || got)?._id };
            })
        );
    })
);

export default router;
