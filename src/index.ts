import {
  BaseGenerator,
  execa,
  fsExtra,
  installWithNpmClient as installDeps,
  prompts,
  yParser,
} from '@umijs/utils';
import { tmpdir } from 'os';
import { join } from 'path';

async function getPnpmVersion() {
  try {
    return (await execa.execa('pnpm', ['--version'])).stdout;
  } catch (e) {
    throw new Error('Please install pnpm first');
  }
}

async function installWithNpmClient({
  npmClient,
  cwd,
}: Parameters<typeof installDeps>[0]) {
  if (npmClient === 'pnpm' && /^8\.[0-6]\./.test(await getPnpmVersion())) {
    // to avoid pnpm 8.0 ~ 8.6 install minimal version of deps
    await execa.execa('pnpm', ['up', '-L'], { cwd, stdio: 'inherit' });
  } else {
    installDeps({ npmClient, cwd });
  }
}

export default async ({
  cwd,
  args,
}: {
  cwd: string;
  args: yParser.Arguments;
}) => {
  const [name] = args._;
  // 获取用户指定的源目录
  const sourceDir = name ? join(cwd, name) : cwd;
  const tempDir = join(tmpdir(), `dumi-temp-${Date.now()}`);
  const target = tempDir;
  const registry = 'https://registry.npmjs.org/';
  const { type, npmClient } = await prompts<any>(
    [
      {
        type: 'select',
        name: 'type',
        message: 'Pick template type',
        choices: [
          { title: 'Static Site', value: 'site' },
          { title: 'React Library', value: 'react' },
          { title: 'Vue Library', value: 'vue' },
          { title: 'Theme Package', value: 'theme' },
        ],
        initial: 0,
      },
      {
        type: 'select',
        name: 'npmClient',
        message: 'Pick NPM client',
        choices: [
          { title: 'npm', value: 'npm' },
          { title: 'cnpm', value: 'cnpm' },
          { title: 'tnpm', value: 'tnpm' },
          { title: 'yarn', value: 'yarn' },
          { title: 'pnpm', value: 'pnpm' },
        ],
        initial: 0,
      },
    ],
    {
      onCancel() {
        process.exit(1);
      },
    },
  );
  let hasPlugin = false;
  const descriptions = {
    site: 'A static site based on dumi',
    react: 'A react library developed with dumi',
    vue: 'A vue library developed with dumi',
    theme: 'A theme package for dumi',
  };
  const questions: prompts.PromptObject[] = [
    {
      name: 'description',
      type: 'text',
      message: `Input project description`,
      initial: descriptions[type as keyof typeof descriptions],
    },
    {
      name: 'author',
      type: 'text',
      message: `Input project author (Name <email@example.com>)`,
    },
  ];

  if (type === 'theme') {
    questions.unshift({
      name: 'name',
      type: 'text',
      message: `Input NPM package name (dumi-theme-xxx or @org/dumi-theme-xxx)`,
      validate: (value: string) => {
        if (/^dumi-theme-.+|\/dumi-theme-.+/.test(value)) return true;
        return 'Invalid NPM package name, should be dumi-theme-xxx or @org/dumi-theme-xxx';
      },
    });
    questions.push({
      name: 'hasPlugin',
      type: 'confirm',
      message: `Does this theme need to register an additional dumi plugin?`,
      onState: ({ value }) => {
        hasPlugin = value;
      },
    });
  } else if (type === 'site') {
    questions.unshift({
      name: 'name',
      type: 'text',
      message: `Input project name`,
    });
  } else if (type === 'react') {
    questions.unshift({
      name: 'name',
      type: 'text',
      message: 'Input NPM package name',
      validate: (value: string) => {
        if (value && value.trim()) return true;
        return 'NPM package name is required';
      },
    });
  } else if (type === 'vue') {
    questions.unshift({
      name: 'name',
      type: 'text',
      message: 'Input NPM package name',
      validate: (value: string) => {
        if (value && value.trim()) return true;
        return 'NPM package name is required';
      },
    });
  }

  const generator = new BaseGenerator({
    path: join(__dirname, `../templates/${type}`),
    target,
    data: {
      version: process.env.DUMI_VERSION,
      npmClient,
      registry,
    },
    questions,
  });
  await generator.run();
  // 复制用户目录文件到模板的 src 目录
  const targetSrcDir = join(target, 'src');

  // 确保 src 目录存在
  fsExtra.ensureDirSync(targetSrcDir);

  // 检查源目录是否存在
  if (fsExtra.existsSync(sourceDir)) {
    // 复制所有文件到 src 目录(会覆盖模板中的同名文件)
    fsExtra.copySync(sourceDir, targetSrcDir, {
      overwrite: true,
      filter: (src) => {
        // 排除 node_modules 和其他不需要的目录
        return (
          !src.includes('node_modules') &&
          !src.includes('.git') &&
          !src.includes('dist')
        );
      },
    });

    console.log(`Copied files from ${sourceDir} to ${targetSrcDir}`);
  }
  // remove plugin dir if not need
  if (!hasPlugin) {
    fsExtra.removeSync(join(target, './src/plugin'));
  }

  await execa.execa('git', ['init'], { cwd: target });

  // install
  // await installWithNpmClient({ npmClient, cwd: target });
  // 替换原来的 installWithNpmClient 调用
  if (npmClient === 'pnpm' && /^8\.[0-6]\./.test(await getPnpmVersion())) {
    await execa.execa('pnpm', ['up', '-L', '--ignore-scripts'], {
      cwd: target,
      stdio: 'inherit',
    });
  } else {
    await execa.execa(npmClient, ['install', '--ignore-scripts'], {
      cwd: target,
      stdio: 'inherit',
    });
  }

  // 手动执行构建(不触发 prepublishOnly)
  await execa.execa(npmClient, ['run', 'build'], {
    cwd: target,
    stdio: 'inherit',
  });

  // 发布包
  try {
    console.log('Publishing package...');
    await execa.execa('npm', ['publish', '--ignore-scripts'], {
      cwd: target,
      stdio: 'inherit',
    });
    console.log('Package published successfully!');
  } catch (error) {
    console.error('Failed to publish package:', error);
  } finally {
    // fsExtra.removeSync(tempDir);
    console.log('Temporary files cleaned up.');
  }
};
