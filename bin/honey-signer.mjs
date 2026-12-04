#!/usr/bin/env node
import { config } from 'dotenv';
import { tsImport } from 'tsx/esm/api';

config({ quiet: true });
const { main } = await tsImport('../src/honey-signer.ts', import.meta.url);
await main();
