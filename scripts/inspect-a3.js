const { getBackend } = require('../dist/modules/backend');
const cdbact = require('../dist/modules/metadata/codebookActions');
const cdb = require('../dist/modules/metadata/codebook');
const path = require('path');

const main = async () => {
    const testFile = '/Users/dusadrian/_ESS9RO.sav';
    const backend = getBackend();
    const actions = cdbact.createCodebookActions({
        getMainWindow: () => null,
        dropTempDir: '/tmp',
    });
    console.log("Loading codebook...");
    await actions.loadCodebookFile(testFile);
    console.log("Loaded!");

    const { ensureVarFragmentFromBackend } = require('../dist/host/electron/variableFragmentAccess');
    const xml = await ensureVarFragmentFromBackend(backend, 'A3_netustm');
    console.log("XML Fragment for A3_netustm:");
    console.log(xml);

    backend.shutdown();
};

main().catch(console.error);
