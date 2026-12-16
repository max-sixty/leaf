# Service cutover matrix

Services scheduled for next week's rollout.

| Service | Region | Owner | Canary | Max lag | Status |
| --- | --- | --- | --- | --- | --- |
| auth-edge | us-east | Maya Lin | 2 h | 120 ms | Ready |
| billing-sync | eu-west | Devon Ortiz | 4 h | 250 ms | Ready |
| checkout-api | us-east | Priya Nair | 4 h | 180 ms | Ready |
| ledger-writer | eu-west | Samira Patel | 6 h | 250 ms | Hold |
| search-indexer | ap-south | Kenji Sato | 2 h | 300 ms | Ready |

## Service notes

- **auth-edge**: Shares the edge ingress pool; pager channel `#edge-oncall`.
- **billing-sync**: Writes to the ledger replica (`replica-eu-2`); pager channel `#billing-oncall`.
- **checkout-api**: Reads from the primary cart store; pager channel `#checkout-oncall`.
- **ledger-writer**: Depends on `billing-sync` completing first; pager channel `#ledger-oncall`.
- **search-indexer**: Rebuilds index shards asynchronously; pager channel `#search-oncall`.
