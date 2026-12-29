"""Zero-thread, zero-LangGraph pure-Python async state runner for Cloudflare Python Workers.

Approved replacement for `langgraph.graph.StateGraph` (which deadlocks the single-threaded
Pyodide/Workers event loop and triggers Cloudflare error code 1101).
Preserves TaskTune's conditional routing, sequential state merging, async execution,
and full compatibility with all 11 external LLM providers via `direct_llm_http.py`.
"""
from __future__ import annotations

import asyncio
import inspect
from typing import Any, Awaitable, Callable

StateDict = dict[str, Any]
NodeFn = Callable[[StateDict], StateDict | Awaitable[StateDict]]
RouterFn = Callable[[StateDict], str]

END = "__END__"


class PureAsyncStateRunner:
    """Minimal, deterministic async state-machine matching LangGraph StateGraph semantics."""

    def __init__(self) -> None:
        self._nodes: dict[str, NodeFn] = {}
        self._edges: dict[str, str] = {}
        self._conditional_edges: dict[str, tuple[RouterFn, dict[str, str] | None]] = {}
        self._entry: str | None = None

    def add_node(self, name: str, fn: NodeFn) -> "PureAsyncStateRunner":
        self._nodes[name] = fn
        return self

    def set_entry_point(self, name: str) -> "PureAsyncStateRunner":
        self._entry = name
        return self

    def add_edge(self, src: str, dst: str) -> "PureAsyncStateRunner":
        self._edges[src] = dst
        return self

    def add_conditional_edges(
        self,
        src: str,
        router: RouterFn,
        mapping: dict[str, str] | None = None,
    ) -> "PureAsyncStateRunner":
        self._conditional_edges[src] = (router, mapping)
        return self

    async def ainvoke(self, initial_state: StateDict, *, max_steps: int = 32) -> StateDict:
        if not self._entry or self._entry not in self._nodes:
            raise ValueError(f"Invalid entry point: {self._entry!r}")

        state = dict(initial_state)
        current: str | None = self._entry
        steps = 0

        while current is not None and current != END:
            steps += 1
            if steps > max_steps:
                raise RuntimeError(f"PureAsyncStateRunner exceeded max_steps={max_steps} at node {current!r}")
            node = self._nodes[current]
            update = node(state)
            if inspect.isawaitable(update):
                update = await update
            if update:
                state.update(update)

            if current in self._conditional_edges:
                router, mapping = self._conditional_edges[current]
                route_key = router(state)
                current = mapping.get(route_key, END) if mapping is not None else route_key
            else:
                current = self._edges.get(current, END)

        return state

    def invoke(self, initial_state: StateDict, *, max_steps: int = 32) -> StateDict:
        return asyncio.run(self.ainvoke(initial_state, max_steps=max_steps))
