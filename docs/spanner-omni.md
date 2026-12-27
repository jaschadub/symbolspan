# Run locally with Spanner Omni instead of Cloud Spanner

To run Symbolspan entirely on your own machine without a Google Cloud project, `gcloud`, or ADC credentials, use **Spanner Omni** in Docker (see the [Spanner Omni setup guide](https://docs.cloud.google.com/spanner-omni/setup) and [editions and licensing overview](https://docs.cloud.google.com/spanner-omni/editions-overview)). Spanner Omni mode is intended for local single-machine experimentation and development; for shared team or enterprise production deployments, use Google Cloud Spanner:

1. Start the local Spanner Omni container with `--network host`, `--cpus=4`, and a named Docker volume (`-v spannercg-omni:/spanner`) so your catalog and graph databases persist across container restarts:

   ```bash
   docker run -d --name spannercg-omni --network host --cpus=4 -v spannercg-omni:/spanner \
     us-docker.pkg.dev/spanner-omni/images/spanner-omni:2026.r4-lts.1 start-single-server
   ```

   **Platform & resource notes:**
   - **Linux `x86_64`:** Run the `docker run` command above directly. Spanner Omni's `start-single-server` mode binds its internal and gRPC API services strictly to loopback (`127.0.0.1:15000`), so `--network host` is required (`-p 15000:15000` bridge forwarding cannot reach loopback inside the container).
   - **macOS:** See the [Spanner Omni setup documentation](https://docs.cloud.google.com/spanner-omni/setup). If you run the container under Docker Desktop, host networking (opt-in, Docker Desktop 4.34+: **Settings -> Resources -> Network -> Enable host networking**) is required.
   - **CPU & memory sizing:** The example above uses `--cpus=4` (Spanner Omni recommends 4 GB of RAM per vCPU, or 16 GB at `--cpus=4`; use `--cpus=2` on memory-constrained workstations). For edition and licensing details, see the [Spanner Omni editions overview](https://docs.cloud.google.com/spanner-omni/editions-overview).

2. Configure this machine for local Spanner Omni (or run `symbolspan setup` interactively and choose **Use local Spanner Omni**):

   ```bash
   # Default local Spanner Omni gRPC port (localhost:15000)
   symbolspan setup --backend omni

   # Or specify a custom local loopback port (for example, localhost:15001)
   symbolspan setup --backend omni --endpoint localhost:15001
   ```

   `setup` verifies that the target endpoint is healthy (`SERVING`), bootstraps the local `codegraph-registry` catalog database, saves `{ "backend": "omni", "endpoint": "localhost:15000", "registryDatabase": "codegraph-registry" }` (or your custom `--endpoint`) to `~/.config/symbolspan/config.json`, and offers to wire MCP into your local coding agents. To switch an already-configured machine to a different local port later, pass `--reconfigure` (for example, `symbolspan setup --backend omni --endpoint localhost:15001 --reconfigure`).

3. Index and manage repositories locally on your machine:

   ```bash
   cd your-project
   symbolspan census
   symbolspan index --store-source
   ```

   From then on, `symbolspan sync`, `symbolspan repos`, `symbolspan status --dashboard`, `symbolspan drop-repo`, and `symbolspan_explore` in your coding agent all work against `omni @ localhost:15000`.
   - **Note on `drop-repo` with Spanner Omni:** Because Spanner Omni executes `DropDatabase` lazily in the background, `symbolspan drop-repo` verifies that the wiped database is clean and retains an empty database shell (`graph: verified clean (<db> — empty database shell kept for re-index on Omni)`) so an immediate `symbolspan index` on the same repo can re-index cleanly without racing a background drop.
   - **Note for Symbolspan contributors:** Running the `*-omni.test.ts` integration suites against a local container (`SYMBOLSPAN_OMNI_ENDPOINT=127.0.0.1:15000`) creates and drops only run-scoped temporary databases (`cg-*`) in `afterAll`, leaving your local `codegraph-registry` and indexed repos untouched.
