import { HttpError } from "./helpers.js";

const MAX_IMAGE_BYTES = 1.1 * 1024 * 1024; // client 1 MB-er moddhe pathay, ektu jayga rakha

// API key shudhu backend-e thake, browser-e jay na
export async function uploadImage(dataUrl) {
    const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) throw new HttpError(400, "invalid_image");
    if (Buffer.byteLength(match[1], "base64") > MAX_IMAGE_BYTES) throw new HttpError(413, "image_too_big");

    const key = process.env.IMGBB_API_KEY;
    if (!key) {
        console.error("IMGBB_API_KEY Vercel-e set kora nei (set korar por Redeploy lagbe)");
        throw new HttpError(502, "upload_failed");
    }

    const res = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(key)}`, {
        method: "POST",
        body: new URLSearchParams({ image: match[1] }),
        signal: AbortSignal.timeout(15000),
    }).catch((err) => {
        console.error("imgbb request failed:", err.message);
        throw new HttpError(502, "upload_failed");
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.data?.url) {
        console.error("imgbb error:", res.status, json?.error?.message);
        throw new HttpError(502, "upload_failed");
    }
    const { url, medium, thumb, width, height } = json.data;
    // medium (~640px) chat bubble-er jonno, url (full) viewer-er jonno
    return { url, thumb: medium?.url || thumb?.url || url, width: Number(width) || undefined, height: Number(height) || undefined };
}
