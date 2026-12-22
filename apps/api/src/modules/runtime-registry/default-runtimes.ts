import type {
  LanguageRuntimeConfig,
  LanguageRuntimeRegistry,
} from '@fun-code/contracts';
import { languageRuntimeConfigSchema } from '@fun-code/validation';

const RAW_DEFAULT_RUNTIMES: LanguageRuntimeConfig[] = [
  {
    languageId: 'python-3.12',
    displayName: 'Python 3.12',
    version: '3.12.7',
    dockerImage: 'python:3.12-alpine',
    compileCmd: null,
    runCmd: 'python3 main.py',
    cpuLimit: 1,
    memoryMb: 256,
    timeoutMs: 2000,
    enabled: true,
    starterTemplate: 'def solve() -> None:\n    pass\n\nif __name__ == "__main__":\n    solve()\n',
  },
  {
    languageId: 'node-22',
    displayName: 'JavaScript (Node 22)',
    version: '22.11.0',
    dockerImage: 'node:22-alpine',
    compileCmd: null,
    runCmd: 'node main.js',
    cpuLimit: 1,
    memoryMb: 256,
    timeoutMs: 2000,
    enabled: true,
    starterTemplate: 'function solve() {\n  // Write your solution here\n}\n\nsolve();\n',
  },
  {
    languageId: 'typescript-5',
    displayName: 'TypeScript 5',
    version: '5.8.2',
    dockerImage: 'node:22-alpine',
    compileCmd: 'npx tsc --strict --noEmitOnError main.ts',
    runCmd: 'node main.js',
    cpuLimit: 1,
    memoryMb: 256,
    timeoutMs: 3000,
    enabled: true,
    starterTemplate: 'function solve(): void {\n  // Write your solution here\n}\n\nsolve();\n',
  },
  {
    languageId: 'cpp-17',
    displayName: 'C++17 (GCC)',
    version: '13.2.0',
    dockerImage: 'gcc:13-alpine',
    compileCmd: 'g++ -std=c++17 -O2 main.cpp -o main',
    runCmd: './main',
    cpuLimit: 1,
    memoryMb: 256,
    timeoutMs: 2000,
    enabled: true,
    starterTemplate: '#include <iostream>\n\nint main() {\n    return 0;\n}\n',
  },
  {
    languageId: 'java-21',
    displayName: 'Java 21',
    version: '21.0.5',
    dockerImage: 'eclipse-temurin:21-alpine',
    compileCmd: 'javac Main.java',
    runCmd: 'java Main',
    cpuLimit: 1,
    memoryMb: 512,
    timeoutMs: 3000,
    enabled: true,
    starterTemplate: 'public class Main {\n    public static void main(String[] args) {\n    }\n}\n',
  },
  {
    languageId: 'sqlite-3',
    displayName: 'SQL (SQLite 3)',
    version: '3.46.0',
    dockerImage: 'python:3.12-alpine',
    compileCmd: null,
    runCmd: 'python3 /workspace/run_sql.py',
    cpuLimit: 1,
    memoryMb: 256,
    timeoutMs: 2000,
    enabled: true,
    starterTemplate: '-- Write a single read-only SELECT query\nSELECT 1;\n',
  },
];

export const DEFAULT_LANGUAGE_RUNTIMES: LanguageRuntimeRegistry =
  Object.fromEntries(
    RAW_DEFAULT_RUNTIMES.map((runtime) => {
      const validated = languageRuntimeConfigSchema.parse(runtime);
      return [validated.languageId, validated];
    }),
  );
