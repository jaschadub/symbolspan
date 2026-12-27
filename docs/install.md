# Install the CLI

Engineers who use a supported agent can [install the plugin](../using-symbolspan.md#install-as-an-agent-plugin-recommended) instead.

To run it without Node.js, use the [Docker image](docker.md).

Platform teams onboarding repositories (`setup`, `census`, `index`, `sync`) — as well as engineers using other coding agents — should install the CLI globally:

1. Check your Node.js version:

   ```bash
   node --version
   ```

   If the version is below 22.16, install Node.js LTS:

   ```bash
   nvm install --lts && nvm use --lts
   ```

   With Homebrew, run `brew install node` (or `brew upgrade node`) instead.

2. Install the CLI:

   ```bash
   npm i -g symbolspan
   ```

   If you have upstream's `@google-cloud/spannercg`, uninstall it first: both provide the `spannercg` command, and only `symbolspan` supports YugabyteDB and PostgreSQL.

3. Confirm that it resolves:

   ```bash
   symbolspan --version
   ```

Next, set up your database: [YugabyteDB](yugabytedb.md), [PostgreSQL](postgresql.md), [Google Cloud Spanner](google-cloud-spanner.md) or [Spanner Omni](spanner-omni.md).
