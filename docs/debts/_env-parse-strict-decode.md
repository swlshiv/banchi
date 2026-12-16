---
id:
title: One byte that is not UTF-8 in .env stops every read of the file
---
## DEBT-env-parse-strict-decode — One byte that is not UTF-8 in .env stops every read of the file

**What.** `envfile.py` `_parse` reads `.env` with a strict UTF-8 decode and catches only `OSError`, so a byte that is not UTF-8 (a Latin-1 character in a comment, for example) makes `get`, `get_live` and `load` raise `UnicodeDecodeError`.

- **Seen.** Found in review of the `banchi session` branch; the strict read is older than that branch. `envfile.set_value`, `holders` and `is_shadowed` do not stop on such a byte, so the command can write the new cookie. The line "The running app reads it on its next call" is then false for that file, because the app's reader raises.
- **Not fixed because** the branch that found it is not the home for a change to the reader every secret goes through.
- **The fix.** Decode with `surrogateescape` in `_parse`, as `set_value` writes it, or refuse the file with one named message.
- **Closes when** a `.env` with a Latin-1 byte reads every other line, or is refused by name, and a case shows it.

**Outcome at risk.** After `banchi session` writes a good cookie, the app still fails to read `.env` and the owner sees no cause.
