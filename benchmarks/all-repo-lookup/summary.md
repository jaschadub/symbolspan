### Overall

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| May clone | 75/75 (100%) | 65.6k (51.4k-86.7k) | 63.5 | 62.1 | 6.7 | - |
| May clone, with the all-repo lookup | 75/75 (100%) | 54.9k (45.4k-74.5k) | 37.9 | 43.9 | 5.3 | 6.1 |
| No access, with the all-repo lookup | 75/75 (100%) | 57.7k (45.9k-80.0k) | 54.6 | 55.4 | 5.9 | 8.4 |

### Find all, across repos

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| May clone | 75/75 (100%) | 65.6k (51.4k-86.7k) | 63.5 | 62.1 | 6.7 | - |
| May clone, with the all-repo lookup | 75/75 (100%) | 54.9k (45.4k-74.5k) | 37.9 | 43.9 | 5.3 | 6.1 |
| No access, with the all-repo lookup | 75/75 (100%) | 57.7k (45.9k-80.0k) | 54.6 | 55.4 | 5.9 | 8.4 |

### library-consumers

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| May clone | 24/24 (100%) | 63.7k (60.8k-69.1k) | 63.5 | 62.6 | 6.0 | - |
| May clone, with the all-repo lookup | 24/24 (100%) | 50.0k (47.0k-51.9k) | 37.9 | 35.5 | 4.0 | 3.0 |
| No access, with the all-repo lookup | 24/24 (100%) | 52.2k (49.8k-55.9k) | 45.2 | 41.2 | 5.3 | 4.7 |

### event-senders

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| May clone | 36/36 (100%) | 78.8k (72.1k-86.7k) | 63.9 | 64.5 | 7.3 | - |
| May clone, with the all-repo lookup | 36/36 (100%) | 68.7k (62.2k-74.5k) | 76.4 | 69.6 | 8.0 | 13.0 |
| No access, with the all-repo lookup | 36/36 (100%) | 71.5k (65.4k-80.0k) | 75.5 | 76.5 | 7.3 | 13.7 |

### class-users

| | Key facts | Tokens, mean (range) | Seconds, median | Seconds, mean | Tool calls | Lookups per run |
|---|---|---|---|---|---|---|
| May clone | 15/15 (100%) | 54.3k (51.4k-58.8k) | 58.9 | 59.1 | 6.7 | - |
| May clone, with the all-repo lookup | 15/15 (100%) | 45.9k (45.4k-46.2k) | 25.8 | 26.6 | 4.0 | 2.3 |
| No access, with the all-repo lookup | 15/15 (100%) | 49.5k (45.9k-51.6k) | 54.6 | 48.5 | 5.0 | 7.0 |

### Matched pairs

- fetch-uses-symbolspan against fetch, 9 pairs: fewer tokens in 8, faster in 8, more key facts in 0, equally many in 9
- blocked-uses-symbolspan against fetch, 9 pairs: fewer tokens in 8, faster in 5, more key facts in 0, equally many in 9
