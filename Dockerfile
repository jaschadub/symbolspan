# Use of this source code is governed by an MIT-style
# license that can be found in the LICENSE file or at
# https://opensource.org/licenses/MIT.

# The Symbolspan CLI, for CI jobs and for trying it without Node.js.
# See docs/docker.md.

# The result is plain JavaScript and WebAssembly, so it is built once, on the
# builder's own platform, for every target platform.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts
# Leave out what the CLI never loads: type declarations, source maps, and the
# grammars it has its own build of (scripts/ci/docker-smoke.sh loads them all).
RUN find dist node_modules -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.cts' -o -name '*.d.mts' \) -delete \
 && find node_modules/tree-sitter-wasms/out -type f ! -name tree-sitter-objc.wasm ! -name tree-sitter-solidity.wasm -delete

FROM alpine:3.24
# git lists the files to index and names the commit. The shell that comes with
# Alpine is what CI systems such as GitLab run job scripts with.
# The upgrade brings fixes that are newer than the Alpine image.
RUN apk upgrade --no-cache \
 && apk add --no-cache nodejs git \
 && git config --system --add safe.directory '*' \
 && ln -s /app/dist/bin/codegraph.js /usr/local/bin/symbolspan
COPY --from=build /app/package.json /app/package.json
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/dist /app/dist
COPY LICENSE /app/LICENSE

# Any user works (docker run --user): only the mounted repo and /tmp are written.
ENV HOME=/tmp
USER 1000:1000
LABEL org.opencontainers.image.source=https://github.com/jaschadub/symbolspan
WORKDIR /repo
ENTRYPOINT ["symbolspan"]
CMD ["--help"]
