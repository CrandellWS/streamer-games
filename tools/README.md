# tools/

## kick-key.mjs — update Chat Play's Kick chat key
Chat Play (`chat/`) reads Kick chat with a public connection key that Kick changes from time to time. The page loads the
current key from `chat/kick-key.json` (fresh on every connect, and again when Kick rejects the key with close code 4001);
the key inside `chat/index.html` is only the fallback.

**When the key changes (the page says "Kick changed its chat key (4001)..."), one line:**

    node tools/kick-key.mjs --write && git add chat/kick-key.json && git commit -m "chore: Kick chat key" && git push

Without `--write` it only prints the key and says whether Kick accepts it. Streamers already connected reconnect on their own.

**Switch Kick reading off for everyone (Kick changed the feed, or Bill says stop):**

    node tools/kick-key.mjs --off "paused" && git add chat/kick-key.json && git commit -m "chore: Kick chat off" && git push

`--on` turns it back on. The relay path (a bot fetching the relay address) is not touched by either.
