#!/bin/bash
# close.sh ID: remove Symbolspan's files and let the benchmark score the workspace
W=/home/user/bench/$1/ws; find -L $W/repos -maxdepth 3 \( -name spannercg.json -o -name .spannercg \) | while read f; do git -C $(dirname $f) ls-files --error-unmatch $(basename $f) >/dev/null 2>&1 || rm -rf $f; done; touch $W/.ecosyncbench/done
