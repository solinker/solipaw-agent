import { capture } from './io.mjs'

/** 工作区里已跟踪文件的改动（不算未跟踪文件）。 */
export async function trackedChanges() {
  const { stdout } = await capture('git', ['status', '--porcelain', '--untracked-files=no'])
  return stdout.split('\n').filter(Boolean)
}

/** 当前分支与它比上游多出的提交数；没有上游时 ahead 为 null。 */
export async function branchState() {
  const branch = (await capture('git', ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
  const counted = await capture('git', ['rev-list', '--count', '@{u}..HEAD'], { allowFailure: true })
  return { branch, ahead: counted.ok ? Number(counted.stdout.trim()) : null }
}
