#!/usr/bin/env node
import { runPlCli } from '../src/pl/index.ts';

process.exitCode = await runPlCli(process.argv.slice(2));

