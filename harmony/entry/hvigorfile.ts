import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getNode, hvigor } from '@ohos/hvigor'
import { hapTasks } from '@ohos/hvigor-ohos-plugin'

hvigor.nodesEvaluated(() => {
  const entry = getNode(__filename)

  entry.registerTask({
    name: 'default@PreserveLauncherIcon',
    dependencies: ['entry:default@ProcessResource'],
    postDependencies: ['entry:default@CompileResource'],
    run() {
      const configPath = join(entry.getNodePath(), 'build/default/intermediates/res/default/resConfig.json')
      const config: { compression?: string } = JSON.parse(readFileSync(configPath, 'utf8'))

      // The SDK transcoder shrinks launcher icons even when media compression is off.
      // Omitting the optional transcoder preserves the 1024px PNGs and keeps PNG validation enabled.
      delete config.compression
      writeFileSync(configPath, JSON.stringify(config), 'utf8')
    },
  })
})

export default { system: hapTasks }
