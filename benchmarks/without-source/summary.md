39 finished runs, 36 of them in complete rounds.

### Overall

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 109/109 (100%) | 109 (100%) | 68.2k (41.6k-94.1k) | 63.3 | 62.2 | 7.8 | 13.7 |
| Own repo on disk, index without source | 107/109 (98%) | 86 (79%) | 74.6k (53.6k-89.6k) | 130.1 | 142.1 | 9.5 | 39.7 |
| Nothing on disk, index without source | 105/109 (96%) | 86 (79%) | 73.7k (43.9k-100.0k) | 135.7 | 148.2 | 10.3 | 39.3 |
| Own repo on disk, no Symbolspan (earlier test) | 42/109 (39%) | - | 60.9k (47.1k-72.7k) | 26.2 | 25.9 | 6.0 | - |

### Find all, across repos

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 45/45 (100%) | 45 (100%) | 54.6k (41.6k-76.8k) | 24.4 | 42.5 | 4.8 | 6.6 |
| Own repo on disk, index without source | 45/45 (100%) | 35 (78%) | 67.8k (53.6k-79.0k) | 130.3 | 148.2 | 7.2 | 50.8 |
| Nothing on disk, index without source | 45/45 (100%) | 35 (78%) | 71.2k (43.9k-100.0k) | 121.6 | 145.2 | 9.0 | 43.8 |
| Own repo on disk, no Symbolspan (earlier test) | 16/45 (36%) | - | 55.4k (47.1k-65.6k) | 16.8 | 20.6 | 5.0 | - |

### Flow, across repos

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 48/48 (100%) | 48 (100%) | 81.1k (71.7k-94.1k) | 90.3 | 83.5 | 10.0 | 21.0 |
| Own repo on disk, index without source | 47/48 (98%) | 41 (85%) | 81.7k (74.4k-89.6k) | 148.2 | 147.0 | 11.6 | 32.8 |
| Nothing on disk, index without source | 47/48 (98%) | 42 (88%) | 82.1k (69.4k-97.2k) | 168.1 | 173.8 | 13.0 | 41.4 |
| Own repo on disk, no Symbolspan (earlier test) | 21/48 (44%) | - | 65.9k (57.5k-71.4k) | 31.1 | 30.4 | 7.0 | - |

### One shared library

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 16/16 (100%) | 16 (100%) | 69.8k (67.0k-72.7k) | 58.4 | 58.4 | 9.5 | 13.0 |
| Own repo on disk, index without source | 15/16 (94%) | 10 (63%) | 73.9k (62.9k-84.9k) | 114.9 | 114.9 | 10.0 | 29.0 |
| Nothing on disk, index without source | 13/16 (81%) | 9 (56%) | 59.2k (56.5k-61.8k) | 91.6 | 91.6 | 6.5 | 23.0 |
| Own repo on disk, no Symbolspan (earlier test) | 5/16 (31%) | - | 62.4k (52.1k-72.7k) | 27.6 | 27.6 | 6.0 | - |

### library-consumers

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 16/16 (100%) | 16 (100%) | 42.8k (42.7k-42.8k) | 21.8 | 21.8 | 3.0 | 1.0 |
| Own repo on disk, index without source | 16/16 (100%) | 16 (100%) | 65.2k (63.0k-67.4k) | 118.6 | 118.6 | 7.0 | 30.5 |
| Nothing on disk, index without source | 16/16 (100%) | 16 (100%) | 65.3k (62.0k-68.7k) | 113.7 | 113.7 | 7.0 | 25.0 |
| Own repo on disk, no Symbolspan (earlier test) | 0/16 (0%) | - | 50.7k (50.5k-50.8k) | 15.4 | 15.4 | 4.0 | - |

### event-senders

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 24/24 (100%) | 24 (100%) | 72.9k (69.0k-76.8k) | 72.1 | 72.1 | 7.0 | 14.5 |
| Own repo on disk, index without source | 24/24 (100%) | 14 (58%) | 77.5k (76.0k-79.0k) | 208.8 | 208.8 | 8.5 | 87.5 |
| Nothing on disk, index without source | 24/24 (100%) | 14 (58%) | 90.6k (81.2k-100.0k) | 224.6 | 224.6 | 13.5 | 81.5 |
| Own repo on disk, no Symbolspan (earlier test) | 16/24 (67%) | - | 64.3k (63.0k-65.6k) | 28.8 | 28.8 | 6.5 | - |

### class-users

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 5/5 (100%) | 5 (100%) | 41.6k (41.6k-41.6k) | 24.4 | 24.4 | 4.0 | 2.0 |
| Own repo on disk, index without source | 5/5 (100%) | 5 (100%) | 53.6k (53.6k-53.6k) | 86.2 | 86.2 | 5.0 | 18.0 |
| Nothing on disk, index without source | 5/5 (100%) | 5 (100%) | 43.9k (43.9k-43.9k) | 49.5 | 49.5 | 4.0 | 6.0 |
| Own repo on disk, no Symbolspan (earlier test) | 0/5 (0%) | - | 47.1k (47.1k-47.1k) | 14.6 | 14.6 | 4.0 | - |

### port-to-vm

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 20/20 (100%) | 20 (100%) | 87.2k (80.3k-94.1k) | 100.2 | 100.2 | 10.0 | 29.0 |
| Own repo on disk, index without source | 20/20 (100%) | 18 (90%) | 76.3k (74.4k-78.3k) | 158.9 | 158.9 | 10.5 | 27.5 |
| Nothing on disk, index without source | 20/20 (100%) | 18 (90%) | 89.8k (82.4k-97.2k) | 223.4 | 223.4 | 15.5 | 52.5 |
| Own repo on disk, no Symbolspan (earlier test) | 8/20 (40%) | - | 71.2k (71.0k-71.4k) | 37.9 | 37.9 | 8.0 | - |

### volume-attach

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 18/18 (100%) | 18 (100%) | 75.7k (71.7k-79.8k) | 63.3 | 63.3 | 9.5 | 13.5 |
| Own repo on disk, index without source | 18/18 (100%) | 16 (89%) | 84.7k (79.8k-89.6k) | 133.1 | 133.1 | 11.0 | 37.5 |
| Nothing on disk, index without source | 18/18 (100%) | 17 (94%) | 80.7k (80.6k-80.8k) | 136.0 | 136.0 | 10.5 | 36.5 |
| Own repo on disk, no Symbolspan (earlier test) | 10/18 (56%) | - | 64.8k (58.4k-71.3k) | 27.5 | 27.5 | 7.0 | - |

### token-check

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 10/10 (100%) | 10 (100%) | 79.9k (79.9k-79.9k) | 90.3 | 90.3 | 11.0 | 20.0 |
| Own repo on disk, index without source | 9/10 (90%) | 7 (70%) | 86.6k (86.6k-86.6k) | 150.9 | 150.9 | 15.0 | 34.0 |
| Nothing on disk, index without source | 9/10 (90%) | 7 (70%) | 69.4k (69.4k-69.4k) | 149.9 | 149.9 | 13.0 | 29.0 |
| Own repo on disk, no Symbolspan (earlier test) | 3/10 (30%) | - | 57.5k (57.5k-57.5k) | 21.4 | 21.4 | 5.0 | - |

### rpc-heartbeat

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 7/7 (100%) | 7 (100%) | 67.0k (67.0k-67.0k) | 60.9 | 60.9 | 8.0 | 14.0 |
| Own repo on disk, index without source | 6/7 (86%) | 5 (71%) | 62.9k (62.9k-62.9k) | 101.9 | 101.9 | 7.0 | 22.0 |
| Nothing on disk, index without source | 5/7 (71%) | 4 (57%) | 56.5k (56.5k-56.5k) | 75.7 | 75.7 | 5.0 | 16.0 |
| Own repo on disk, no Symbolspan (earlier test) | 0/7 (0%) | - | 52.1k (52.1k-52.1k) | 22.8 | 22.8 | 5.0 | - |

### limit-rules

| | Key facts | Confirmed | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|---|
| Own repo on disk, index with source | 9/9 (100%) | 9 (100%) | 72.7k (72.7k-72.7k) | 55.8 | 55.8 | 11.0 | 12.0 |
| Own repo on disk, index without source | 9/9 (100%) | 5 (56%) | 84.9k (84.9k-84.9k) | 127.9 | 127.9 | 13.0 | 36.0 |
| Nothing on disk, index without source | 8/9 (89%) | 5 (56%) | 61.8k (61.8k-61.8k) | 107.5 | 107.5 | 8.0 | 30.0 |
| Own repo on disk, no Symbolspan (earlier test) | 5/9 (56%) | - | 72.7k (72.7k-72.7k) | 32.4 | 32.4 | 7.0 | - |

### Matched pairs

- blocked-nosource-symbolspan against blocked-source-symbolspan, 12 pairs: fewer tokens in 3, faster in 0, more key facts in 0, equally many in 10
- nofiles-nosource-symbolspan against blocked-source-symbolspan, 12 pairs: fewer tokens in 4, faster in 0, more key facts in 0, equally many in 9

### Missed facts

- token-check blocked-nosource-symbolspan 1: token cache
- token-check nofiles-nosource-symbolspan 1: X-Identity-Status
- rpc-heartbeat blocked-nosource-symbolspan 1: half the timeout
- rpc-heartbeat nofiles-nosource-symbolspan 1: half the timeout, MessagingTimeout
- limit-rules nofiles-nosource-symbolspan 1: strict-two-level not implemented
