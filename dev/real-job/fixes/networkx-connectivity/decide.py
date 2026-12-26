"""Whether the approximation stays at or below the exact node connectivity."""

import itertools
import random

import networkx as nx
import pytest


def above(G):
    found, real = nx.approximation.node_connectivity(G), nx.node_connectivity(G)
    return found > real and f"{found} for {real}: {sorted(G.edges())}"


def digraphs(nodes, count, seed):
    pick = random.Random(seed)
    pairs = list(itertools.permutations(range(nodes), 2))
    for _ in range(count):
        G = nx.DiGraph()
        order = pick.sample(range(nodes), nodes)
        G.add_nodes_from(order)
        G.add_edges_from(p for p in pairs if pick.random() < pick.choice((0.3, 0.5, 0.8)))
        yield G


def test_node_nothing_points_to():
    assert not above(nx.DiGraph([(0, 1), (1, 2), (2, 0), (3, 0)]))


def test_node_that_points_to_nothing():
    assert not above(nx.DiGraph([(0, 1), (1, 2), (2, 0), (0, 3)]))


def test_only_one_order_of_a_pair_shows_it():
    G = nx.DiGraph([(0, 3), (1, 2), (2, 1), (3, 0), (3, 1), (3, 2)])
    assert not above(G)
    assert not above(G.reverse())


def test_every_digraph_of_four_nodes():
    pairs = list(itertools.permutations(range(4), 2))
    wrong = []
    for n in range(len(pairs) + 1):
        for edges in itertools.combinations(pairs, n):
            G = nx.DiGraph(edges)
            if len(G) > 1 and (what := above(G)):
                wrong.append(what)
    assert not wrong, (len(wrong), wrong[:3])


@pytest.mark.parametrize("nodes", [5, 6, 7])
def test_random_digraphs(nodes):
    wrong = [what for G in digraphs(nodes, 1500, nodes) if (what := above(G))]
    assert not wrong, (len(wrong), wrong[:3])


def test_complete_digraph_with_self_loops():
    G = nx.complete_graph(5, nx.DiGraph)
    G.add_edges_from((n, n) for n in range(5))
    assert not above(G)


def test_complete_multidigraph_with_parallel_edges():
    G = nx.complete_graph(5, nx.MultiDiGraph)
    G.add_edges_from(list(G.edges()))
    assert not above(G)


def test_complete_graph_with_self_loops():
    G = nx.complete_graph(5)
    G.add_edges_from((n, n) for n in range(5))
    assert not above(G)


def test_still_finds_connectivity_where_it_did():
    for G, n in (
        (nx.complete_graph(5, nx.DiGraph), 4),
        (nx.cycle_graph(6, nx.DiGraph), 1),
        (nx.cycle_graph(6).to_directed(), 2),
        (nx.petersen_graph(), 3),
        (nx.octahedral_graph(), 4),
        (nx.octahedral_graph().to_directed(), 4),
    ):
        assert nx.approximation.node_connectivity(G) == n
