# CF-00 integrity • 2026-12-29

All 13 frozen files and three later migrations matched before and after tests. The 589 entries in the prior candidate source manifest matched by path and SHA-256. No changes to the 871 inventoried paths during the reruns.

| Path | Verified SHA-256 |
|---|---|
| workers/api/migrations/0001_initial_d1_schema.sql | `0d1c812063c16d3b3019323fc44ef929aad2c66dda3f8055fc307cac3fa04dd0` |
| workers/api/migrations/0002_schema_migrations_and_tracking.sql | `6ca5a4eb1530a64229f0508e5df9cf5b41f331fe9f1b6387a9e53a4e19fd9c14` |
| workers/api/migrations/0003_subtasks_and_conversations.sql | `b0b81c469678b0eab5a0383fc34ad297a394af6cc2fb63e6bec267d08b7d4f73` |
| workers/api/migrations/0004_knowledge_rag_and_quotas.sql | `766ba27f6d214192a59e79bce005e78bee7269b86dae124dec7d44f699ba12e1` |
| workers/api/src/services/rag_engine.mjs | `89cb12643980d43898907a6a68a790df5fe5b3f85e39ee499d3d54782d1dc03f` |
| workers/api/src/services/rag_engine_v2_baseline.mjs | `5c80877aefe05f15ebd609873c0c887ee39bccbef5795fbd3e9509e2bf3988ad` |
| workers/api/src/services/rag_engine_v3_baseline.mjs | `ef7f00dfb8ce78bfae165f8f5033f4e60415e7972e72ac1ab4fe60e8ebe5a43a` |
| workers/api/tests/es8_rag_holdout_eval.test.mjs | `5e68a2c3a1f1e62e996ff2f6411fab3f4395ab2675a0bff7105dad7cde5b15c4` |
| workers/api/tests/es8_rag_holdout_v2_eval.test.mjs | `9228f53511003123dccb7168649c1b02928f5f8d892c62cd0d511ce523c81a48` |
| workers/r4-2-gateway/migrations/0005_p1_schema_parity.sql | `21508f529d1690ef8848c7b94daecc63b336f6e28e5ab1fbffbb80dcf708371a` |
| workers/r4-2-gateway/migrations/0006_wave2_schema_foundation.sql | `574047dbb6acefab525e9e61d1923af4d0becaf2376fca20a2a36fc530083a2e` |
| docs/security/endpoint-authorization-matrix.csv | `a01df428a953b17490bd2d2714c536951409f5890bb6f10fa481c55b5b290119` |
| tasktune-agents/agent1_chatbot/nodes.py | `35b82d5876c4b466cf7e617b11849fd05b456cf67061ff304db38eac63db85ed` |
| workers/r4-2-gateway/migrations/0007_daily_request_usage.sql | `fc8ce5b8c1e4e03187f4c4adb6b152bf8c39a6574271d382b279010d93a1e304` |
| workers/r4-2-gateway/migrations/0008_task_creators.sql | `d113a51925a4447d74bb69fe910bec20e6c263330906f8e2288dfc50e09b4351` |
| workers/r4-2-gateway/migrations/0009_user_settings.sql | `92b505b4508d5a7251d9e5de6cdf2f34c693284f6e136ccb798b4175fa552ef9` |

The 222-entry private archive passed ZIP CRC and all per-file hashes. Archive SHA-256 `a712754fee2dc8b4c43b18f962803d89ef373f9a95d30c1df150c3206a407e9d`. The prior candidate aggregate is `7d31a318382a852cecc89f8d9eff28df5fcb4cd44f85a642f048b55adc3ee1b9`. Six gateway files differ from the earlier recovery delta as recorded in the R4 handoff. All six match the later candidate.

- workers/r4-2-gateway/src/core/auth_boundary.mjs
- workers/r4-2-gateway/src/core/d1_sql_repo.mjs
- workers/r4-2-gateway/src/core/rbac.mjs
- workers/r4-2-gateway/src/p1_routes.mjs
- workers/r4-2-gateway/src/router.mjs
- workers/r4-2-gateway/wrangler.toml
