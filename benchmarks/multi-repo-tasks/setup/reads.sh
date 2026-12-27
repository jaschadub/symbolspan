#!/bin/bash
# reads.sh CASE: solution files read since open.sh
find -L /home/user/w/src/benchmark/tasks/$1/{gold,hidden} -type f -newerat 2002-01-01 | wc -l
