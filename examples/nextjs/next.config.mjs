import { withAutoImport } from '@ahmadghouri/auto-import/next'

export default withAutoImport({
  imports: ['react', 'next'],
  dirs: ['components', 'lib'],
})({})
