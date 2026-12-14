import { Router } from "express";
import { requireToken, requireUser } from "../helpers.js";
import blocks from "./blocks.js";
import conversations from "./conversations.js";
import friends from "./friends.js";
import messages from "./messages.js";
import users from "./users.js";

const router = Router();

router.use(requireToken);
router.use("/users", users);
router.use(requireUser);
router.use("/friends", friends);
router.use("/blocks", blocks);
router.use("/conversations", conversations);
router.use("/messages", messages);

export default router;
