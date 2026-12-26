-------------------------- MODULE PublishUpgrades --------------------------
(* PublishProtocol with two versions of Symbolspan on one database, and with *)
(* `sync --no-local-state`, for two runs. A spec of its own, because every   *)
(* run can be of four kinds and three runs would take too long.              *)
EXTENDS PublishProtocol
=============================================================================
