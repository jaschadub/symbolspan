# Symbolspan on PostgreSQL

Keep the shared graph on your own PostgreSQL server or a managed one, version 14 or later. Start with the quick start on one machine, then set up [a server for your team](#run-postgresql-for-your-team).

## Quick start with PostgreSQL

You need Docker, or a server you already have, and the [CLI](install.md).

1. Start a server and wait until it accepts connections, or skip this step if you have one. This one is for trying it out, and is reachable from this machine only:

   ```bash
   docker run -d --name symbolspan-postgres -e POSTGRES_PASSWORD=change-me \
     -p 127.0.0.1:5432:5432 -v symbolspan-postgres:/var/lib/postgresql postgres:18
   until docker exec symbolspan-postgres pg_isready -h 127.0.0.1 >/dev/null 2>&1; do sleep 1; done
   ```

2. Connect this machine to it. `setup` also creates the catalog database, `codegraph-registry`, if it is missing:

   ```bash
   export SYMBOLSPAN_POSTGRES_PASSWORD=change-me
   symbolspan setup --backend postgres
   ```

   The output is similar to the following:

   ```
   ┌  Connect this machine to PostgreSQL
   │
   ●  Connected to postgres @ localhost:5432 — catalog "codegraph-registry" is ready (0 repositories).
   │
   ●  Saved to ~/.config/symbolspan/config.json.
   │
   └  Ready. Index a repo:  cd <repo> && symbolspan index
   ```

   For a server elsewhere, add its address: `--endpoint 'postgresql://<user>@<host>:5432'`.

3. Save the password where your agent can read it too. The `export` above only reaches programs started from that terminal:

   ```bash
   echo 'localhost:5432:*:postgres:change-me' >> ~/.pgpass && chmod 600 ~/.pgpass
   ```

4. Index a repo and connect your agent: follow the YugabyteDB quick start [from step 3](yugabytedb.md#quick-start-with-yugabytedb). Everything after the connection is the same.

To remove the trial server **and every graph in it**, run `docker rm -f symbolspan-postgres && docker volume rm symbolspan-postgres`.

## Run PostgreSQL for your team

**Create two users.** Each repo gets its own database, so the user that runs `index` needs `CREATEDB`. Engineers only read. This lets `cg_reader` read every database on the server, including repos added later, so use a server that holds nothing else private:

```sql
CREATE ROLE cg_writer LOGIN CREATEDB PASSWORD '...';
CREATE ROLE cg_reader LOGIN PASSWORD '...';
GRANT pg_read_all_data TO cg_reader;
```

**Platform team.** Connect with the writing user first, because `setup` creates the catalog. Then [index your repos](yugabytedb.md#quick-start-with-yugabytedb) from step 3:

```bash
export SYMBOLSPAN_POSTGRES_PASSWORD='...'
symbolspan setup --backend postgres \
  --endpoint 'postgresql://cg_writer@db.example.com:5432?sslrootcert=/etc/ssl/db-ca.crt'
```

**Engineers.** Run the same command with `cg_reader`, or ask the agent plugin to "Set up Symbolspan". Keep the password in `~/.pgpass`, or set the variable where your agent starts. Then open an onboarded repo and ask, or name any repo that `symbolspan repos` lists. (`symbolspan connect` is for Google Cloud Spanner only.)

**Address.** List one host. Standby servers refuse writes, so with replication use the address that follows the primary. Connect to PostgreSQL directly: connection poolers such as PgBouncer have not been tested.

**Passwords** are never accepted in the endpoint or saved. Set `SYMBOLSPAN_POSTGRES_PASSWORD` or `PGPASSWORD`, or use `~/.pgpass`. Versions up to 0.1.25 need the variables on this page with `SPANNERCG_` in front instead of `SYMBOLSPAN_`; see [old and new names](../using-symbolspan.md#names-from-before-the-rename).

**TLS** is off for loopback addresses and `sslmode=verify-full` everywhere else. Managed services often use their own certificate authority: download its certificate and name it with `sslrootcert`, as above. `sslmode=disable`, `require` and `verify-ca` work too.

**CI.** Set these instead of running `setup`, then run `symbolspan sync --no-local-state --store-source` after each merge. The repo needs its committed `symbolspan.json`:

```bash
export SYMBOLSPAN_SPANNER_BACKEND=postgres
export SYMBOLSPAN_SPANNER_ENDPOINT='postgresql://cg_writer@db.example.com:5432'
export SYMBOLSPAN_POSTGRES_PASSWORD=...   # from your CI's secret store
```

**Connections.** A process opens up to 8 per database it works with, and PostgreSQL allows 100 in total by default. For a busy team raise `max_connections`, or lower `SYMBOLSPAN_POSTGRES_POOL_SIZE`. A client that finds the server full waits up to 30 seconds for a free connection.

**Large repositories.** The largest one tested is Kubernetes (20,662 files, 277,263 symbols): 77 seconds for the first upload and 1.2 GB on disk, on one 4-core machine. By default every new process downloads all symbols to build an exact search index. With `SYMBOLSPAN_NO_SEARCH_SHIM=1` it searches in the database instead, which cut one question in a new process from 6 seconds to 1.3; [questions in plain words](../using-symbolspan.md#ask-in-your-own-words) then find the right file less often.

The [differences from Google Cloud Spanner](yugabytedb.md#run-yugabytedb-for-your-team) listed for YugabyteDB apply here too. Managed services, failover to a standby and hundreds of repos on one server have not been tested. [How the backend is tested](yugabytedb-testing.md#postgresql) has the results.
