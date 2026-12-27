# Use Symbolspan with Docker

The image `ghcr.io/jaschadub/symbolspan` holds the CLI, so nothing needs Node.js. Use it to [sync repos from CI](#sync-from-ci) or to [try Symbolspan on one machine](#try-it-with-docker-compose).

For agents on your laptop, use [the plugin or the CLI](../using-symbolspan.md#configure-your-agents) instead: an agent starts Symbolspan as a local command that reads your checkout.

**Versions.** Images start with the first release after 0.1.25, for amd64 and arm64. Until then, or to run unreleased code, build it from a clone of this repo: `docker build -t ghcr.io/jaschadub/symbolspan .`

**What is in it.** Alpine Linux with Node.js, git and the CLI. `sync` needs git to list files and to check that a commit is newer than the published one, and CI systems such as GitLab need the shell. There is no npm and no compiler. It runs as user 1000, not as root.

## Sync from CI

Commit `symbolspan.json` to the repo and [publish it once](yugabytedb.md#quick-start-with-yugabytedb). Then sync after each merge. The checkout can be mounted read-only, because `--no-local-state` writes nothing to it.

GitHub Actions, with the address and password stored as secrets:

```yaml
name: Symbolspan
on:
  push:
    branches: [main]
concurrency: symbolspan
jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # lets sync refuse a commit older than the published one
      - run: |
          docker run --rm -v "$PWD:/repo:ro" \
            -e SYMBOLSPAN_SPANNER_BACKEND=yugabyte \
            -e SYMBOLSPAN_SPANNER_ENDPOINT \
            -e SYMBOLSPAN_YUGABYTE_PASSWORD \
            ghcr.io/jaschadub/symbolspan:latest sync --no-local-state --store-source
        env:
          SYMBOLSPAN_SPANNER_ENDPOINT: ${{ secrets.SYMBOLSPAN_SPANNER_ENDPOINT }}
          SYMBOLSPAN_YUGABYTE_PASSWORD: ${{ secrets.SYMBOLSPAN_YUGABYTE_PASSWORD }}
```

GitLab CI, with the same three variables set in the project's CI/CD settings:

```yaml
symbolspan:
  image:
    name: ghcr.io/jaschadub/symbolspan:latest
    entrypoint: [""]
  variables:
    GIT_DEPTH: 0
  script:
    - symbolspan sync --no-local-state --store-source
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

- **Pin a version.** Replace `latest` with a version number, so that upgrades happen when you choose. The first sync after an upgrade uploads the whole repo once.
- **Other databases.** [Sync from CI](../repo-management.md#sync-from-ci) lists the variables for PostgreSQL and Google Cloud Spanner.
- **Compiler-exact references.** The image has no SCIP tools. Build the SCIP file in an earlier step, inside the checkout, and add `--scip <file>`.
- **Private certificate authority.** Mount its certificate, for example with `-v /etc/ssl/yb-ca.crt:/yb-ca.crt:ro`, and add `?sslrootcert=/yb-ca.crt` to the endpoint.
- **Permission denied.** If user 1000 can't read the checkout, add `--user "$(id -u):$(id -g)"`.

## Try it with Docker Compose

[`compose.yaml`](../compose.yaml) starts a one-node YugabyteDB and runs the CLI next to it. You need Docker Compose 2.20 or later. The database doesn't check passwords, so it is reachable from your machine only. For a real one, see [Run YugabyteDB for your team](yugabytedb.md#run-yugabytedb-for-your-team).

1. Download the file, and define a shortcut for this terminal:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/jaschadub/symbolspan/main/compose.yaml -o ~/symbolspan-compose.yaml
   export SYMBOLSPAN_USER="$(id -u):$(id -g)"   # so that files in your repo stay yours
   symbolspan() { docker compose --progress quiet -f ~/symbolspan-compose.yaml run --rm symbolspan "$@"; }
   ```

2. Publish a repo. The first run also starts the database:

   ```bash
   cd your-project
   symbolspan index --store-source
   ```

   Accept the suggested name. It is written to `symbolspan.json`.

3. Ask about it from the terminal:

   ```bash
   symbolspan explore "how does a payment request reach the database"
   symbolspan uses <names...>   # every use of a name, in all repos you published
   symbolspan sync --store-source   # after you change something
   ```

Run the commands from the top folder of a repo: only the current folder is visible to the CLI. To use another one, set `SYMBOLSPAN_REPO` to its full path.

**Connect an agent.** This needs Node.js. Open a new terminal, so that the shortcut is gone, [install the CLI](install.md), and run `symbolspan setup --backend yugabyte`, then `symbolspan install`. The database listens on `localhost:5433`. If that port is taken, for example by the [quick start](yugabytedb.md#quick-start-with-yugabytedb), set `YUGABYTE_PORT` before step 2.

The [dashboard](../using-symbolspan.md#search-code-in-the-dashboard) can't be opened from the image: it accepts connections from its own machine only, which here is the container.

To remove the trial **and every graph in it**, run `docker compose -f ~/symbolspan-compose.yaml down --volumes`.
