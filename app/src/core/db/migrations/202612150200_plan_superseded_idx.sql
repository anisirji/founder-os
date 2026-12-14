-- Plan domain (A2): version-chain lookups (get_block_history walks superseded_by).
CREATE INDEX IF NOT EXISTS `plan_blocks_superseded_idx` ON `plan_blocks` (`superseded_by`);
