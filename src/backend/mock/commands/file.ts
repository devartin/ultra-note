/** file_pick / file_save_grant (§9.14): browser file picker and download-backed write grants. */
import { BackendError } from '../../errors';
import type { MockHandlers } from '../ctx';

export const handlers: MockHandlers = {
  file_pick: (req, ctx) => {
    if (req.folder) {
      // As Rust: a folder is only for imports. A browser can't hand a folder over as one grant, so the preview asks
      // for the folder zipped (the importer reads a zip of Markdown files as a Markdown folder).
      if (req.purpose !== 'import') throw new BackendError('INVALID', 'only imports can use a folder', { field: 'folder' });
      return ctx.grants.pick(req.purpose, ['zip'], false);
    }
    const exts = req.filters.flatMap((f) => f.extensions).filter((e) => e && e !== '*');
    const accept = req.purpose === 'image' && exts.length === 0 ? ['image/*'] : exts;
    return ctx.grants.pick(req.purpose, accept, req.multiple);
  },
  file_save_grant: (req, ctx) => ctx.grants.saveGrant(req.purpose, req.suggestedName),
};
