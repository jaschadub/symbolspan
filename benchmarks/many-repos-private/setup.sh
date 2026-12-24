#!/usr/bin/env bash
# Collects the setup commands that were run one by one. Not run as a whole.
# Needs: a symbolspan checkout at ab6a852, built, and YugabyteDB from the repo:
#   YB_MASTER_MB=768 YB_TSERVER_MB=4096 scripts/ci/yugabyte-start.sh 2025.2.9.1-b3 1
# Afterwards, before the runs of each kind of access, take away what that kind must not reach:
#   blocked  delete or pack away src, corpus, checkouts and git, and keep the git server stopped
#   fetch    keep only git, and start the server:
#            GIT_PASSWORD=... GIT_LOG=... python3 git-server.py "$BENCH_ROOT/git" 8418
#   cloned   keep only checkouts
# prompt.mjs needs BENCH_NAMES=$BENCH_ROOT/names.tsv BENCH_CHECKOUTS=$BENCH_ROOT/checkouts BENCH_WORK=$BENCH_ROOT/work
# and BENCH_GIT=http://reader:<password>@localhost:8418
set -euo pipefail
: "${BENCH_ROOT:?folder for the test}" "${SYMBOLSPAN_JS:?.../dist/bin/codegraph.js}"
HERE="$(cd "$(dirname "$0")" && pwd)"; S="node $SYMBOLSPAN_JS"; cd "$BENCH_ROOT"; mkdir -p src corpus git checkouts work
while read -r r sha; do
  git init -q "src/$r"; git -C "src/$r" fetch -q --depth 1 "https://github.com/openstack/$r" "$sha"; git -C "src/$r" checkout -q FETCH_HEAD; echo "$r" >> repos.txt
done <<'L'
nova f965b100c43f86fb9a92da68223ce60fce532bcb
neutron 8b7193b8b7d88f216b6ab89814750d9e8a2ed779
cinder b6b0b13f4b7d62ca15f0464160c85976522270b8
glance 6e785614000210615a12a50abf5b4879d06efd5c
keystone bd7019c1d0638e43773ceeb05b8e4455e0201bc5
ironic 7b4423d8930cab69d3837aa4882fd7811dd7bef4
heat bc961674421a89125aa415a1eb5a674f9c99f9d2
octavia 3a4942cab2dcfb33753e8ae148825bcd5d768e3c
designate 3efefa27fd3840492730a4e8d0381f155eeb305a
barbican a65b3799cde32cba7aadba1b3dc16861518636e6
manila 415064aa991b1382ddebed47fa6028c96f4b0e3f
magnum 7b51997b94b4c3c4132156fc5b892bdfc78b9885
trove 1cb061cbc3a2eccb50beb8c524f94afa65fcbf65
placement 0f8123b47fc6948164ada868907497d12da890fb
cyborg 7ecd705acde60f58f83d90452d3392c923480426
masakari 6c53f33e75dfb7243b9b335006499eb6faba06bc
mistral be2941a2e6fd88c94e4001fb979d8c4f8eccf9f7
watcher 471c801f11e59c70f6abce823a82a55f656362a2
aodh 19a312012aeaa960c6bb8901ea05f2493704294c
zaqar 13de35bfe0e6902679f99146c4209264c2867134
oslo.config 43e7101b254aed77927e749ee42732b9a664664b
oslo.messaging 6d66495b7f3fe5ca7b91dd29087b7b25cc0617c6
oslo.db 27cc52c69355caba276aa511e19c00dd56aafa2f
oslo.policy 1ba12b667f931073317b6cc5f1b62ef7e6c7af3e
oslo.context 43e577f6742ec36e15419235be347f74d32f0bea
oslo.service 3c152ed34bef732a695539f192b59a30a56af9f3
oslo.concurrency 358d99adb3660cfaf5841887b3bfa4026a0c8f12
oslo.cache f0ca2d00a37fd28206af6778435ca1285b826573
oslo.middleware a5251b660b48d01dbcf7bcdf6c596296834dc666
oslo.utils 2c0aee65e966303b6f9f350687bf70a0d2f8f77b
oslo.limit 149564ef6582c64e5d863dd9113e5ff531678ccb
oslo.versionedobjects 903ba23765c8024caa81766fe6965263c90bd09a
oslo.privsep 5675744ceafbf313aa1770b86be3c08fc0b0f298
keystonemiddleware 284b2e41f076bba1c776de4cc86d79d223bca824
keystoneauth f6c857b4a890699227449dd882ed911d95e6d6ba
neutron-lib 0798dc5c39d7d4642365e76c0df04f93043c3062
os-vif c9c164d57ad4ee2d0811567709b562d03520d390
os-brick 64b98bbf91ec4f981d7aad96da9b3228d4810285
taskflow 77182ba80217d01657cca6597aba3343b0cb0582
tooz dee5f2b8863b823e3df41880867913b3a5ce16fd
castellan 3f95132a607598881baf3a3792be7d69083e9ad9
openstacksdk 8999ec66a3f50c358fc4eff0dadcb6a996647b82
L
python3 -I "$HERE/disguise.py" src corpus repos.txt > names.tsv
$S setup --backend yugabyte --endpoint postgresql://yugabyte@127.0.0.1:5433 </dev/null
for r in $(ls corpus); do
  (cd "corpus/$r"; $S census --yes >/dev/null 2>&1 || true
   SPANNERCG_REGISTRY_REPO_ID="meridian/$r" $S index --store-source --no-local-state -f </dev/null)
  git clone -q --bare "corpus/$r" "git/$r.git"; cp -a "corpus/$r" "checkouts/$r"
done
for a in fetch fetch-symbolspan blocked blocked-symbolspan; do
  node -p 'Object.entries(JSON.parse(require("fs").readFileSync(process.argv[1]))).map(([q, v]) => `${q} ${v.home}`).join("\n")' "$HERE/questions.json" | while read -r q home; do
    for n in 1 2 3; do mkdir -p "work/$a/$q.$n"; cp -a "checkouts/$home" "work/$a/$q.$n/"; done; done; done
