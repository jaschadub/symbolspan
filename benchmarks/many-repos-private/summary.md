
### Overall

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 208/210 (99%) | 73.0k (50.4k-100.2k) | 29.7 | 30.1 | 8.3 | - |
| May clone | 208/210 (99%) | 72.1k (50.8k-99.6k) | 48.0 | 48.8 | 8.3 | - |
| May clone, with Symbolspan | 210/210 (100%) | 81.3k (52.7k-120.0k) | 60.7 | 79.0 | 10.3 | 34.5 |
| No access | 75/210 (36%) | 60.9k (47.1k-73.3k) | 26.4 | 25.4 | 6.1 | - |
| No access, with Symbolspan | 208/210 (99%) | 89.6k (72.4k-108.4k) | 55.1 | 138.0 | 11.7 | 126.5 |

### Find all, across repos

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 75/75 (100%) | 59.7k (50.4k-76.1k) | 22.2 | 22.6 | 5.9 | - |
| May clone | 75/75 (100%) | 64.7k (50.8k-89.3k) | 64.0 | 62.1 | 7.0 | - |
| May clone, with Symbolspan | 75/75 (100%) | 72.6k (52.7k-93.5k) | 120.5 | 127.1 | 8.4 | 70.4 |
| No access | 24/75 (32%) | 53.3k (47.1k-65.6k) | 16.8 | 19.2 | 4.9 | - |
| No access, with Symbolspan | 75/75 (100%) | 88.3k (75.5k-105.0k) | 324.7 | 286.6 | 13.2 | 308.2 |

### Flow, across repos

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 85/87 (98%) | 90.3k (82.2k-100.2k) | 36.2 | 37.8 | 11.4 | - |
| May clone | 85/87 (98%) | 84.1k (78.3k-99.6k) | 39.1 | 48.5 | 10.2 | - |
| May clone, with Symbolspan | 87/87 (100%) | 94.9k (85.4k-120.0k) | 49.5 | 55.7 | 12.2 | 15.9 |
| No access | 36/87 (41%) | 68.2k (57.5k-73.3k) | 32.8 | 30.6 | 7.3 | - |
| No access, with Symbolspan | 85/87 (98%) | 97.9k (87.5k-108.4k) | 55.0 | 54.4 | 11.7 | 20.3 |

### One shared library

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 48/48 (100%) | 67.0k (62.3k-76.8k) | 29.3 | 29.7 | 7.2 | - |
| May clone | 48/48 (100%) | 65.2k (60.4k-71.6k) | 28.0 | 29.3 | 7.2 | - |
| May clone, with Symbolspan | 48/48 (100%) | 74.0k (68.2k-83.3k) | 42.2 | 41.8 | 10.0 | 8.3 |
| No access | 15/48 (31%) | 61.5k (52.1k-72.7k) | 27.3 | 26.9 | 6.2 | - |
| No access, with Symbolspan | 48/48 (100%) | 79.1k (72.4k-88.7k) | 39.8 | 40.4 | 9.5 | 13.2 |

### library-consumers

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 24/24 (100%) | 55.5k (54.1k-57.5k) | 22.2 | 21.4 | 5.3 | - |
| May clone | 24/24 (100%) | 59.0k (57.1k-61.8k) | 64.3 | 65.1 | 5.7 | - |
| May clone, with Symbolspan | 24/24 (100%) | 77.2k (65.9k-92.3k) | 122.0 | 120.8 | 8.7 | 56.7 |
| No access | 0/24 (0%) | 50.3k (49.4k-50.8k) | 14.4 | 15.1 | 4.0 | - |
| No access, with Symbolspan | 24/24 (100%) | 80.6k (76.7k-85.7k) | 164.8 | 139.3 | 10.3 | 120.7 |

### event-senders

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 36/36 (100%) | 72.6k (67.9k-76.1k) | 27.0 | 27.8 | 7.7 | - |
| May clone | 36/36 (100%) | 81.8k (76.9k-89.3k) | 64.0 | 63.5 | 8.7 | - |
| May clone, with Symbolspan | 36/36 (100%) | 84.1k (75.6k-93.5k) | 144.9 | 160.9 | 9.3 | 111.0 |
| No access | 24/36 (67%) | 61.4k (55.6k-65.6k) | 28.4 | 27.8 | 6.3 | - |
| No access, with Symbolspan | 36/36 (100%) | 100.4k (93.9k-105.0k) | 324.7 | 357.1 | 16.7 | 350.7 |

### class-users

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 15/15 (100%) | 51.1k (50.4k-51.5k) | 19.9 | 18.6 | 4.7 | - |
| May clone | 15/15 (100%) | 53.3k (50.8k-55.6k) | 54.0 | 57.7 | 6.7 | - |
| May clone, with Symbolspan | 15/15 (100%) | 56.4k (52.7k-58.6k) | 102.0 | 99.4 | 7.3 | 43.7 |
| No access | 0/15 (0%) | 48.1k (47.1k-49.7k) | 14.6 | 14.7 | 4.3 | - |
| No access, with Symbolspan | 15/15 (100%) | 83.9k (75.5k-92.6k) | 354.6 | 363.4 | 12.7 | 453.3 |

### port-to-vm

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 30/30 (100%) | 86.6k (82.6k-93.7k) | 34.8 | 36.4 | 10.3 | - |
| May clone | 30/30 (100%) | 80.6k (79.4k-82.6k) | 67.2 | 63.1 | 10.0 | - |
| May clone, with Symbolspan | 30/30 (100%) | 98.4k (85.4k-120.0k) | 66.1 | 71.8 | 14.0 | 15.7 |
| No access | 12/30 (40%) | 71.9k (71.0k-73.3k) | 35.7 | 36.2 | 8.0 | - |
| No access, with Symbolspan | 30/30 (100%) | 95.4k (87.5k-102.7k) | 61.2 | 61.0 | 13.0 | 18.0 |

### volume-attach

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 27/27 (100%) | 85.6k (82.2k-87.9k) | 35.9 | 35.8 | 11.0 | - |
| May clone | 27/27 (100%) | 80.6k (78.3k-84.1k) | 35.8 | 35.1 | 9.0 | - |
| May clone, with Symbolspan | 27/27 (100%) | 88.7k (85.7k-93.9k) | 46.2 | 44.2 | 10.7 | 14.0 |
| No access | 15/27 (56%) | 66.8k (58.4k-71.3k) | 31.1 | 29.7 | 8.3 | - |
| No access, with Symbolspan | 27/27 (100%) | 96.4k (94.6k-97.4k) | 49.7 | 49.0 | 10.3 | 18.3 |

### token-check

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 28/30 (93%) | 98.8k (96.5k-100.2k) | 40.9 | 41.4 | 13.0 | - |
| May clone | 28/30 (93%) | 91.0k (83.6k-99.6k) | 39.1 | 47.4 | 11.7 | - |
| May clone, with Symbolspan | 30/30 (100%) | 97.5k (93.4k-104.5k) | 49.5 | 51.2 | 12.0 | 18.0 |
| No access | 9/30 (30%) | 65.9k (57.5k-71.2k) | 23.6 | 26.0 | 5.7 | - |
| No access, with Symbolspan | 28/30 (93%) | 101.8k (92.8k-108.4k) | 55.0 | 53.1 | 11.7 | 24.7 |

### rpc-heartbeat

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 21/21 (100%) | 65.2k (62.3k-69.1k) | 29.6 | 30.4 | 7.3 | - |
| May clone | 21/21 (100%) | 66.8k (62.2k-71.6k) | 25.9 | 28.5 | 7.3 | - |
| May clone, with Symbolspan | 21/21 (100%) | 75.4k (71.4k-83.3k) | 39.3 | 39.6 | 9.7 | 8.7 |
| No access | 0/21 (0%) | 53.1k (52.1k-54.3k) | 22.8 | 23.2 | 5.3 | - |
| No access, with Symbolspan | 21/21 (100%) | 83.6k (78.4k-88.7k) | 41.6 | 42.4 | 9.3 | 15.0 |

### limit-rules

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| All repos on disk | 27/27 (100%) | 68.8k (63.8k-76.8k) | 29.0 | 29.1 | 7.0 | - |
| May clone | 27/27 (100%) | 63.6k (60.4k-68.7k) | 30.2 | 30.1 | 7.0 | - |
| May clone, with Symbolspan | 27/27 (100%) | 72.6k (68.2k-77.1k) | 47.4 | 43.9 | 10.3 | 8.0 |
| No access | 15/27 (56%) | 69.8k (67.6k-72.7k) | 32.1 | 30.5 | 7.0 | - |
| No access, with Symbolspan | 27/27 (100%) | 74.5k (72.4k-78.7k) | 38.7 | 38.4 | 9.7 | 11.3 |

### Matched pairs

- fetch-symbolspan against fetch, 24 pairs: fewer tokens in 3, faster in 3, more key facts in 2, equally many in 22
- blocked-symbolspan against blocked, 24 pairs: fewer tokens in 1, faster in 0, more key facts in 24, equally many in 0
- blocked-symbolspan against cloned, 24 pairs: fewer tokens in 2, faster in 0, more key facts in 1, equally many in 22
- blocked-symbolspan against fetch, 24 pairs: fewer tokens in 1, faster in 3, more key facts in 0, equally many in 24

### Missed facts

- token-check blocked-symbolspan 2: X-Identity-Status
- token-check blocked-symbolspan 3: token cache
- token-check fetch 2: token cache
- token-check fetch 3: token cache
- token-check cloned 1: token cache
- token-check cloned 3: token cache
