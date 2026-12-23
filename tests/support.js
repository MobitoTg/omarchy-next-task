// Draws the same ids every run, so the golden scenarios can be replayed.
exports.mulberry32 = function (seed) {
    let a = seed >>> 0
    return function () {
        a = (a + 0x6D2B79F5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

// Key-sorted JSON, so objects built in different orders (or in another vm context) compare equal.
function canon(v) {
    if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]"
    if (v && typeof v === "object") {
        return "{" + Object.keys(v).sort().filter((k) => v[k] !== undefined)
            .map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}"
    }
    return JSON.stringify(v === undefined ? null : v)
}
exports.canon = canon
exports.hash = (v) => require("crypto").createHash("sha1").update(canon(v)).digest("hex").slice(0, 16)
