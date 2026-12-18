import asyncio
from importlib.metadata import entry_points

import pytest
from nat.builder.workflow_builder import WorkflowBuilder
from nat.memory.models import MemoryItem
from nat.tool.memory_tools.add_memory_tool import AddToolConfig
from nat.tool.memory_tools.get_memory_tool import GetToolConfig
from nat.tool.memory_tools.delete_memory_tool import DeleteToolConfig

plugin, = entry_points(group="nat.components", name="claude_mem")
provider = plugin.load()


def client(root, project="demo"):
    return provider.ClaudeMem(provider.ClaudeMemConfig(project=project, data_dir=root))


def test_builtin_tools(tmp_path):
    async def run():
        async with WorkflowBuilder() as builder:
            config = provider.ClaudeMemConfig(project="demo", data_dir=tmp_path)
            await builder.add_memory_client("history", config)
            options = dict(memory="history", user_id="alice")
            add = await builder.add_function("save", AddToolConfig(**options))
            get = await builder.add_function("recall", GetToolConfig(**options))
            delete = await builder.add_function("forget", DeleteToolConfig(**options))
            await add.ainvoke({"memory": "Canary port 9812"})
            query = {"query": "Canary", "top_k": 1}
            assert "9812" in await get.ainvoke(query)
            await delete.ainvoke({})
            assert "9812" not in await get.ainvoke(query)
    asyncio.run(run())


def test_isolation_and_deletion(tmp_path):
    async def run():
        a, b = client(tmp_path), client(tmp_path, "other")
        for c, user, value in [(a, "../alice", "red"), (a, "bob", "blue"), (b, "../alice", "green")]:
            await c.add_items([MemoryItem(user_id=user, memory="colour " + value)])
        assert len(await a.search("colour", user_id="../alice")) == 1
        await a.remove_items(user_id="../alice")
        assert not await a.search("colour", user_id="../alice")
        assert (await a.search("colour", user_id="bob"))[0].memory == "colour blue"
        assert (await b.search("colour", user_id="../alice"))[0].memory == "colour green"
    asyncio.run(run())


def test_restart_conversation_and_concurrent_writes(tmp_path):
    async def run():
        c = client(tmp_path)
        await asyncio.gather(*(c.add_items([MemoryItem(
            user_id="a", tags=["incident"], metadata={"number": i},
            conversation=[{"role": "user", "content": f"Delta incident number {i}"}]
        )]) for i in range(4)))
        hits = await client(tmp_path).search("Delta", top_k=2, user_id="a")
        assert len(hits) == 2
        assert all(h.tags == ["incident"] and str(h.metadata["number"]) in h.memory for h in hits)
        assert len(await c.search("Delta", user_id="a")) == 4
    asyncio.run(run())


def test_invalid_requests(tmp_path):
    c = client(tmp_path)
    for request in (c.remove_items(user_id=" "), c.search(" ", user_id="a"),
                    c.search("x", top_k=0, user_id="a"),
                    c.add_items([MemoryItem(user_id="a")]),
                    c.add_items([MemoryItem(user_id=u, memory="note") for u in ["a", "b"]])):
        with pytest.raises(ValueError):
            asyncio.run(request)
    assert not list(tmp_path.iterdir())
    with pytest.raises(TypeError):
        c.remove_items(user_id="a", memory_id="1")


def test_redaction(tmp_path):
    async def run():
        key = "nvapi-" + "k" * 40
        c = client(tmp_path)
        await c.add_items([MemoryItem(user_id="a", memory="credential " + key,
                                      tags=[key], metadata={"value": key})])
        hit, = await c.search("credential", user_id="a")
        assert key not in hit.model_dump_json()
    asyncio.run(run())


def test_example_config():
    from pathlib import Path
    from nat.runtime.loader import load_config
    config = load_config(Path(__file__).with_name("example.yml"))
    assert isinstance(config.memory["history"], provider.ClaudeMemConfig)
    assert isinstance(config.functions["save_note"], AddToolConfig)
    assert isinstance(config.functions["find_note"], GetToolConfig)


def test_decision_context_with_scoped_history(tmp_path):
    import json

    async def run():
        config = provider.ClaudeMemConfig(project="demo", data_dir=tmp_path, decision_context=True)
        c = provider.ClaudeMem(config)
        for body in ["Changed the cache from red to green.",
                     "Adopted blue for the cache, retiring green.",
                     "The cache now uses purple instead of blue."]:
            await c.add_items([MemoryItem(user_id="a", memory=body)])
        query = "What cache did we use two revisions ago?"
        result = await provider.ClaudeMem(config).search(query, user_id="a")
        assert len(result) == 1 and "decision-context" in result[0].tags
        fact = json.loads(result[0].memory)
        assert fact["recorded"] == "green" and len(fact["sources"]) == 2
        assert not await c.search(query, user_id="b")
        assert not await client(tmp_path, "other").search(query, user_id="a")
        await c.remove_items(user_id="a")
        assert not await c.search(query, user_id="a")
    asyncio.run(run())
