# Recovery runtime integration

New server-only composition, not mounted or scheduled. Instantiate once with the existing Supabase service client and account vault. Invoke explicitly from the future authorized recovery command or existing central coordinator, never from GET status. Keep enabled false until database and demo checks pass. No order submission capability. Market metadata uses fixed Spot Testnet, 15-minute TTL, maximum 20 entries. Credentials are read for the reservation account, not the currently selected account. Existing shared recovery cooldown remains five minutes.

Before activation: verify SQL 069–075, close legacy unverified release path, protect account disconnect while pending, verify owner authorization and rate limits, test actual Testnet recovery. No new polling. Rollback before integration: remove these five new files. No database migration in this batch.
