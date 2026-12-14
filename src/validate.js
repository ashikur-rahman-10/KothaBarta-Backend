export const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;

// "01712-345678", "8801712345678", "+8801712345678" sob eki format-e
export function normalizePhone(input) {
    let phone = String(input || "").replace(/[\s\-()]/g, "");
    if (/^01\d{9}$/.test(phone)) phone = `+88${phone}`;
    else if (/^8801\d{9}$/.test(phone)) phone = `+${phone}`;
    return /^\+\d{8,15}$/.test(phone) ? phone : "";
}

export const usernameBase = (email) =>
    String(email).split("@")[0].toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 14) || "user";

export const pairKey = (a, b) => [String(a), String(b)].sort().join(":");
