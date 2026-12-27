#!/bin/bash
# Adds this sandbox's CA bundle to every container so package downloads pass TLS checks.
if [ "$1" = run ] || [ "$1" = create ]; then c=$1; shift; B=/root/.ccr/ca-bundle.crt
X=(); case " $* " in *" --network host "*|*" --network=host "*) X=(-e "HTTPS_PROXY=$HTTPS_PROXY" -e "https_proxy=$HTTPS_PROXY" -e "NO_PROXY=localhost,127.0.0.1" -e "no_proxy=localhost,127.0.0.1");; esac
exec /usr/bin/docker $c "${X[@]}" -e UV_HTTP_TIMEOUT=300 -e GONOSUMDB=upper.io -e UV_NATIVE_TLS=1 -e UV_SYSTEM_CERTS=1 -e COREPACK_NPM_REGISTRY=https://registry.npmjs.org -v $B:/etc/ssl/certs/ca-certificates.crt:ro -v $B:/etc/ssl/cert.pem:ro -e SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt -e NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt -e REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt -e CURL_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt -e GIT_SSL_CAINFO=/etc/ssl/certs/ca-certificates.crt -e PIP_CERT=/etc/ssl/certs/ca-certificates.crt "$@"; fi
if [ "$1" = compose ]; then B=/root/.ccr/ca-bundle.crt; A=(); done=0
for x in "$@"; do A+=("$x"); if [ $done = 0 ] && [ "$x" = run ]; then done=1; A+=(-v $B:/etc/ssl/certs/ca-certificates.crt:ro -e UV_HTTP_TIMEOUT=300 -e GONOSUMDB=upper.io -e UV_NATIVE_TLS=1 -e UV_SYSTEM_CERTS=1 -e SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt -e NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt -e REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt -e PIP_CERT=/etc/ssl/certs/ca-certificates.crt -e GIT_SSL_CAINFO=/etc/ssl/certs/ca-certificates.crt); fi; done
exec /usr/bin/docker "${A[@]}"; fi
exec /usr/bin/docker "$@"
