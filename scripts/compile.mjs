import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import solc from 'solc';
import { keccak256 } from 'viem';

const root = new URL('../', import.meta.url);
const file = 'contracts/Tuck.sol';
const source = readFileSync(new URL(file, root), 'utf8');
const input = {
  language: 'Solidity',
  sources: { [file]: { content: source } },
  settings: {
    evmVersion: 'cancun',
    optimizer: { enabled: true, runs: 200 },
    viaIR: true,
    outputSelection: { [file]: { Tuck: ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
  },
};
const output = JSON.parse(solc.compile(JSON.stringify(input)));
for (const issue of output.errors ?? []) console.error(issue.formattedMessage);
if (output.errors?.some(issue => issue.severity === 'error')) process.exit(1);

const { abi, evm } = output.contracts[file].Tuck;
const bytecode = '0x' + evm.bytecode.object;
const runtime = '0x' + evm.deployedBytecode.object;
if (evm.deployedBytecode.object.length / 2 > 24576) throw Error('Escrow exceeds the EVM runtime size limit');
const codeHash = keccak256(runtime);
mkdirSync(new URL('.local/', root), { recursive: true });
writeFileSync(new URL('.local/Tuck.input.json', root), JSON.stringify(input) + '\n');
writeFileSync(new URL('.local/Tuck.json', root), JSON.stringify({ abi, bytecode, runtime, codeHash }) + '\n');
const entries = abi.map(entry => '  ' + JSON.stringify(entry)).join(',\n');
const generated = '// Generated from contracts/Tuck.sol by npm run compile.\n' +
  "export const escrowCodeHash = '" + codeHash + "'\n" +
  'export const tuckAbi = [\n' + entries + '\n] as const\n';
const target = new URL('src/contract.ts', root);
if (!existsSync(target) || readFileSync(target, 'utf8') !== generated) writeFileSync(target, generated);
