import { createEslintConfig } from '@fun-code/config/eslint';

export default createEslintConfig({
  tsconfigRootDir: import.meta.dirname,
  environment: 'browser',
});
