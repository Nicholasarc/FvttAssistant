#!/usr/bin/env node
import { runDmCli } from '../src/dm/index.ts';

process.exitCode = await runDmCli(process.argv.slice(2));
