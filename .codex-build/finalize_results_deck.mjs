import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const workspaceDir = 'C:/Users/akihi/Documents/nestjs-backend';
const skillDir = 'C:/Users/akihi/.codex/plugins/cache/openai-primary-runtime/presentations/26.1025.11240/skills/presentations';
const stagingDir = path.join(workspaceDir, '.codex-finalizer');
const finalPath = path.join(workspaceDir, 'output', 'TOFLA_with_results_and_discussion.pptx');
const candidatePath = path.join(workspaceDir, '.codex-build', 'TOFLA_with_results_draft.pptx');
const { finalizePresentation } = await import(pathToFileURL(path.join(skillDir, 'container_tools', 'artifact_tool_utils.mjs')).href);
await fs.mkdir(stagingDir, { recursive: true });
await fs.mkdir(path.dirname(finalPath), { recursive: true });
const result = await finalizePresentation({
  workspaceDir,
  candidatePath,
  finalPath,
  pythonExecutable: 'C:/Users/akihi/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe',
  integrityValidatorPath: path.join(skillDir, 'container_tools', 'inspect_presentation_package_integrity.py'),
  layoutValidatorPath: path.join(skillDir, 'container_tools', 'inspect_presentation_layout_geometry.py'),
  layoutArgs: ['--expected-slide-size-emu', '12192000,6858000', '--validate-bullet-geometry', '--validate-heading-fit'],
  verifyArtifactToolImport: true,
  receiptPath: path.join(stagingDir, 'TOFLA_with_results_and_discussion.validation.json'),
});
console.log(JSON.stringify(result, null, 2));
