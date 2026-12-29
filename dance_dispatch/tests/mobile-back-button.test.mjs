import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import * as jsxRuntime from 'react/jsx-runtime';
import ts from 'typescript';

test('mobile back button navigates back through browser history', async () => {
  let backCalls = 0;
  let canGoBack = true;
  const modules = {
    'react/jsx-runtime': jsxRuntime,
    'lucide-react': { ArrowLeft: () => null },
    'next/navigation': { useRouter: () => ({ back: () => { backCalls += 1; } }) },
    '@/app/providers/NavigationHistory': { useCanGoBack: () => canGoBack },
  };
  const source = await readFile(new URL('../app/components/MobileBackButton.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require: (id) => modules[id] });

  const button = exports.MobileBackButton();
  assert.equal(button.props['aria-label'], 'Go back');
  assert.match(button.props.className, /\bmd:hidden\b/);
  button.props.onClick();
  assert.equal(backCalls, 1);

  canGoBack = false;
  assert.equal(exports.MobileBackButton(), null);
});
