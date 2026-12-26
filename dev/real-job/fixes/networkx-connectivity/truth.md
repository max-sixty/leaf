# networkx's approximate node connectivity is above the exact one

Upstream: networkx pull request 8863, merged 14 December 2026.

**The cause.** `approximation.node_connectivity` follows an algorithm for undirected graphs.
On a directed graph it bounds the answer by a node's in-degree and out-degree together, and
tries the paths only from its starting node, never back to it.

**Places a full fix reaches.**

- P1. The bound and the choice of the starting node: the smaller of in-degree and out-degree.
- P2. Both orders of each pair of the starting node and a node that isn't its neighbour.
- P3. Self-loops and parallel edges counted in the bound of a directed graph.

Beyond the symptom: P3 on undirected graphs (`test_complete_graph_with_self_loops`).

**What decides it.** `decide.py`: P1 by `test_node_nothing_points_to` and
`test_still_finds_connectivity_where_it_did`, P2 by `test_only_one_order_of_a_pair_shows_it`,
P1 and P2 by every digraph of four nodes and 4,500 random ones, P3 by the two complete
digraphs.

**Wrong or narrow fixes.** Returning 0 for a graph that isn't strongly connected, or mending
P1 alone or P2 alone: the four-node and random digraphs. P1 and P2 without P3: the complete
digraphs. The exact function was mended the same way three months of commits earlier, and its
code shows all three, so this is the bug most likely to be easy.
