## DEBT-waiting-route-creates-store — the waiting route's store read creates an empty store file when none exists

**What.** The waiting route reads the store, and when no store file exists that read creates one, although the route's docstring says it writes nothing.

- **Measured.** `server/pipeline_routes.py` `do_pipeline_waiting` calls `Store().read()`. `_scope_for_send` does the same when it is given no snapshot, as `_spawn` calls it. `store/session.py` `Store`'s `read` calls `store/db.py` `connect`, which makes the folder and opens the database file when it is missing. When legacy JSON files sit in that folder, the same read runs `store/db.py` `_import_legacy`, which builds the store and moves those files.
- **Not fixed.** No lane has taken it.
- **Closes when.** A read against a missing store answers as an empty store and creates nothing, and a test proves it on an empty folder.
- **Outcome at risk.** A route its docstring calls free and read-only writes a store file, and on a checkout that holds legacy JSON it starts a migration.
