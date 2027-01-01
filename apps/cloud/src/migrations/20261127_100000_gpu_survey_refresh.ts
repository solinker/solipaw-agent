import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 只动数据：新增行、改份额和 WebGPU 架构拼写。运行中的版本照常读写；Intel Mac 的型号只下发给声明支持的客户端。
export const effect: MigrationEffect = { compatible: true }

/**
 * 显卡目录按真实网页采样重做（2026-11-27）。
 *
 * 来源：web3dsurvey.com 的 WebGL2 厂商页（Google Inc. (Intel/AMD/Apple/NVIDIA/NVIDIA Corporation)）里
 * “Renderers by Platform”和“Platform Share”（2026-11-27 读取）。字符串一字不改，且必须过内核对该系统的格式检查；
 * 页面里带 `, or similar` 的是站点自己归并出来的，不是真机字符串，不收；Windows 平台下混入的 Apple、OpenGL 写法
 * 是伪造或改写的，不收；Apple 的 M6、A18 Pro 无法核实，不收。
 *
 * - 份额（`steam_share_pct` 列，现在表示“该系统的网页用户里占的百分比”，不再是 Steam 玩家份额）：
 *   厂商在该系统的占比（Platform Share）× 型号在厂商页里的占比，再在该系统内归一到 100。Windows 的网页用户里
 *   Intel 43.7%、NVIDIA 30.3%、AMD 13.9%，和 Steam 玩家（NVIDIA 六成以上）差别很大。采样里没出现的旧型号份额置空
 *   （不进随机池，仍可手选）。Linux 样本很小，只把三家厂商的比例按采样（Intel 55.8%、AMD 23.2%、NVIDIA 21.0%）
 *   重新折算，厂商内的相对比例不变。macOS 的厂商比例是 Apple 94.3%、Intel 4.4%、AMD 1.3%（Chrome 用户，不含 Safari）。
 * - WebGPU 架构的拼写按 Dawn 生成代码：`gen-12lp`、`gen-12hp`、`xe-2lpg`、`xe-2hpg`；此前目录写成 `gen-12-lp` 等，
 *   真实 Chrome 不会报这种写法。新增型号的架构按设备号查 Dawn 的掩码表，查不到的不写（保持原生）。
 * - Intel Mac（macOS 里厂商不是 Apple 的型号）：字符串是 `ANGLE (Intel|AMD, ANGLE Metal Renderer: 设备名, Unspecified Version)`，
 *   只有 macOS x64 构建的内核、或声称 macOS 的别的系统的内核能用；Apple 芯片的 macOS 内核会拒绝。
 * - 新增的 Apple M5 Pro、M5 Max：核数取 Apple 2026-03 发布页（M5 Pro 15 或 18 核，M5 Max 18 核），内存按
 *   `navigator.deviceMemory` 的口径（向下取 2 的幂，上限 32）。
 *
 * 已有的行一律不删：已保存的配置引用的是 WebGL 字符串。`down` 删掉新增的行，份额和拼写不恢复。
 */
type Seed = {
  gpuId: string
  status: 'active'
  platform: 'windows' | 'macos'
  vendor: string
  name: string
  family?: string
  architecture?: string
  segment: string
  tier: string
  evidence: 'observed'
  webglVendor: string
  webglRenderer: string
  webgpuVendor?: string
  webgpuArchitecture?: string
  steamSharePct: number
  shareMonth: string
  capabilityProfile?: string
  releaseYear?: number
  chipCores?: number[]
  chipMemoryGib?: number[]
  sourceNote: string
}

const seeds: Seed[] = [
  {"gpuId": "windows-amd-radeon-graphics-1638", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) Graphics", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)", "steamSharePct": 2.424, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-a7a8", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x0000A7A8) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 2.267, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-iris-xe-graphics-46a6", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Iris(R) Xe Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A6) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 2.024, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-graphics-15e7", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon (TM) Graphics", "architecture": "rdna-2", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon (TM) Graphics (0x000015E7) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-2", "steamSharePct": 1.962, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-iris-xe-graphics-a7a1", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Iris(R) Xe Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x0000A7A1) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 1.902, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-iris-xe-graphics-46a8", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Iris(R) Xe Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A8) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 1.855, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-9b41", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x00009B41) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 1.848, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-620-5917", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics 620", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 1.7, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-iris-xe-graphics-a7a0", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Iris(R) Xe Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x0000A7A0) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 1.565, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-630-9bc8", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics 630", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00009BC8) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 1.498, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-arc-graphics-7d55", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Arc(TM) Graphics", "family": "Intel Xe-LPG (Meteor Lake)", "architecture": "xe-lpg", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Arc(TM) Graphics (0x00007D55) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "xe-lpg", "steamSharePct": 1.491, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-graphics-1681", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) Graphics", "architecture": "rdna-2", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001681) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-2", "steamSharePct": 1.459, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-46a3", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x000046A3) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 1.275, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-730-4692", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics 730", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics 730 (0x00004692) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 1.228, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-9bc4", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x00009BC4) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 1.187, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-hd-graphics-520-1916", "platform": "windows", "vendor": "Intel", "name": "Intel(R) HD Graphics 520", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) HD Graphics 520 (0x00001916) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 1.174, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-a788", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x0000A788) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 1.167, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-630-3e9b", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics 630", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E9B) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 1.154, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-graphics-7d45", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Graphics", "family": "Intel Xe-LPG (Meteor Lake)", "architecture": "xe-lpg", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Graphics (0x00007D45) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "xe-lpg", "steamSharePct": 1.147, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-graphics-164c", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) Graphics", "architecture": "rdna-2", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) Graphics (0x0000164C) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-2", "steamSharePct": 1.135, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-graphics-7d67", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Graphics", "family": "Intel Xe-LPG (Meteor Lake)", "architecture": "xe-lpg", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Graphics (0x00007D67) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "xe-lpg", "steamSharePct": 1.106, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-a78b", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x0000A78B) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 1.012, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-2080-1e82", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 2080", "architecture": "turing", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 2080 (0x00001E82) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "turing", "steamSharePct": 1.006, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-5060-2d05", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 5060", "architecture": "blackwell", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 (0x00002D05) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "blackwell", "steamSharePct": 0.983, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-8a56", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Gen11", "architecture": "gen-11", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x00008A56) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-11", "steamSharePct": 0.904, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-graphics-7d41", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Graphics", "family": "Intel Xe-LPG (Meteor Lake)", "architecture": "xe-lpg", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Graphics (0x00007D41) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "xe-lpg", "steamSharePct": 0.89, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-4060-ti-2803", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 4060 Ti", "architecture": "lovelace", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002803) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "lovelace", "steamSharePct": 0.871, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-a721", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x0000A721) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.81, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-3070-2488", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3070", "architecture": "ampere", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002488) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "ampere", "steamSharePct": 0.796, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-9a60", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x00009A60) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.776, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-46b3", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x000046B3) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.702, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-graphics-1506", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) Graphics", "architecture": "rdna-3", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001506) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-3", "steamSharePct": 0.698, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-4628", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x00004628) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.688, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-770-a780", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics 770", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics 770 (0x0000A780) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.675, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-46d0", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x000046D0) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.668, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-600-3185", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics 600", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics 600 (0x00003185) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.621, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-hd-graphics-630-5912", "platform": "windows", "vendor": "Intel", "name": "Intel(R) HD Graphics 630", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) HD Graphics 630 (0x00005912) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.607, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-3050-2584", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3050", "architecture": "ampere", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 (0x00002584) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "ampere", "steamSharePct": 0.566, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-3060-2487", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3060", "architecture": "ampere", "segment": "desktop", "tier": "high", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002487) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "ampere", "steamSharePct": 0.562, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-770-4690", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics 770", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics 770 (0x00004690) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.54, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-4060-laptop-gpu-28a0", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 4060 Laptop GPU", "architecture": "lovelace", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU (0x000028A0) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "lovelace", "steamSharePct": 0.534, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-9a68", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x00009A68) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.506, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-graphics-a7ab", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Graphics (0x0000A7AB) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.506, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-3050-laptop-gpu-25a2", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3050 Laptop GPU", "architecture": "ampere", "segment": "laptop", "tier": "entry", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU (0x000025A2) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "ampere", "steamSharePct": 0.482, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-2060-1f08", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 2060", "architecture": "turing", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 (0x00001F08) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "turing", "steamSharePct": 0.482, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-hd-graphics-0152", "platform": "windows", "vendor": "Intel", "name": "Intel(R) HD Graphics", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) HD Graphics (0x00000152) Direct3D11 vs_5_0 ps_5_0, D3D11)", "steamSharePct": 0.465, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-3070-ti-2482", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3070 Ti", "architecture": "ampere", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Ti (0x00002482) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "ampere", "steamSharePct": 0.463, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-4050-laptop-gpu-28e1", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 4050 Laptop GPU", "architecture": "lovelace", "segment": "laptop", "tier": "entry", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 4050 Laptop GPU (0x000028E1) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "lovelace", "steamSharePct": 0.445, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-hd-graphics-5500-1616", "platform": "windows", "vendor": "Intel", "name": "Intel(R) HD Graphics 5500", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) HD Graphics 5500 (0x00001616) Direct3D11 vs_5_0 ps_5_0, D3D11)", "steamSharePct": 0.432, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-a7a9", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x0000A7A9) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.418, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-46d1", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics (0x000046D1) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.418, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-5060-laptop-gpu-2d59", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 5060 Laptop GPU", "architecture": "blackwell", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 Laptop GPU (0x00002D59) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "blackwell", "steamSharePct": 0.412, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-740m-graphics-1901", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon 740M Graphics", "architecture": "rdna-3", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon 740M Graphics (0x00001901) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-3", "steamSharePct": 0.4, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-uhd-graphics-630-3e91", "platform": "windows", "vendor": "Intel", "name": "Intel(R) UHD Graphics 630", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E91) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.398, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-graphics-46d4", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Graphics", "family": "Intel Xe-LP (Gen12)", "architecture": "gen-12lp", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Graphics (0x000046D4) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-12lp", "steamSharePct": 0.391, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-arc-140t-gpu-16gb-7d51", "platform": "windows", "vendor": "Intel", "name": "Intel(R) Arc(TM) 140T GPU (16GB)", "family": "Intel Xe-LPG (Meteor Lake)", "architecture": "xe-lpg", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) Arc(TM) 140T GPU (16GB) (0x00007D51) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "intel", "webgpuArchitecture": "xe-lpg", "steamSharePct": 0.371, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-3050-2507", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3050", "architecture": "ampere", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 (0x00002507) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "ampere", "steamSharePct": 0.37, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-3060-laptop-gpu-2520", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3060 Laptop GPU", "architecture": "ampere", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU (0x00002520) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "ampere", "steamSharePct": 0.37, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-intel-hd-graphics-family-0a16", "platform": "windows", "vendor": "Intel", "name": "Intel(R) HD Graphics Family", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, Intel(R) HD Graphics Family (0x00000A16) Direct3D11 vs_5_0 ps_5_0, D3D11)", "steamSharePct": 0.364, "capabilityProfile": "d3d-intel", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-3080-2206", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3080", "architecture": "ampere", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 (0x00002206) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "ampere", "steamSharePct": 0.337, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-gt-710-128b", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce GT 710", "segment": "desktop", "tier": "entry", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce GT 710 (0x0000128B) Direct3D11 vs_5_0 ps_5_0, D3D11)", "steamSharePct": 0.337, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-graphics-15d8", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) Graphics", "architecture": "gcn-5", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) Graphics (0x000015D8) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-5", "steamSharePct": 0.333, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-3060-2503", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3060", "architecture": "ampere", "segment": "desktop", "tier": "high", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002503) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "ampere", "steamSharePct": 0.3, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-860m-graphics-1114", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) 860M Graphics", "architecture": "rdna-3", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) 860M Graphics (0x00001114) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-3", "steamSharePct": 0.286, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-3050-6gb-laptop-gpu-25ec", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 3050 6GB Laptop GPU", "architecture": "ampere", "segment": "laptop", "tier": "entry", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 6GB Laptop GPU (0x000025EC) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "ampere", "steamSharePct": 0.271, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-gt-730-1287", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce GT 730", "segment": "desktop", "tier": "entry", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce GT 730 (0x00001287) Direct3D11 vs_5_0 ps_5_0, D3D11)", "steamSharePct": 0.267, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-rx-580-2048sp-6fdf", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon RX 580 2048SP", "architecture": "gcn-4", "segment": "desktop", "tier": "entry", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon RX 580 2048SP (0x00006FDF) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.256, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-610m-164e", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) 610M", "architecture": "rdna-2", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) 610M (0x0000164E) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-2", "steamSharePct": 0.256, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-gt-1030-1d01", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce GT 1030", "architecture": "pascal", "segment": "desktop", "tier": "entry", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce GT 1030 (0x00001D01) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "pascal", "steamSharePct": 0.253, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-nvidia-geforce-rtx-4070-laptop-gpu-2820", "platform": "windows", "vendor": "NVIDIA", "name": "NVIDIA GeForce RTX 4070 Laptop GPU", "architecture": "lovelace", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (NVIDIA)", "webglRenderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Laptop GPU (0x00002820) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "nvidia", "webgpuArchitecture": "lovelace", "steamSharePct": 0.243, "capabilityProfile": "d3d-nvidia", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-610m-1506", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) 610M", "architecture": "rdna-3", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) 610M (0x00001506) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-3", "steamSharePct": 0.236, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-vega-3-graphics-15d8", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) Vega 3 Graphics", "architecture": "gcn-5", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) Vega 3 Graphics (0x000015D8) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-5", "steamSharePct": 0.228, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-graphics-1900", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) Graphics", "architecture": "rdna-3", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001900) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-3", "steamSharePct": 0.189, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-780m-graphics-15bf", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon 780M Graphics", "architecture": "rdna-3", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon 780M Graphics (0x000015BF) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-3", "steamSharePct": 0.157, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-rx550-550-series-699f", "platform": "windows", "vendor": "AMD", "name": "Radeon RX550/550 Series", "architecture": "gcn-4", "segment": "desktop", "tier": "entry", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, Radeon RX550/550 Series (0x0000699F) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.146, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-740m-graphics-15c8", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon 740M Graphics", "architecture": "rdna-3", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon 740M Graphics (0x000015C8) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-3", "steamSharePct": 0.14, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-vega-8-graphics-15dd", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) Vega 8 Graphics", "architecture": "gcn-5", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) Vega 8 Graphics (0x000015DD) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-5", "steamSharePct": 0.138, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-780m-15bf", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) 780M", "architecture": "rdna-3", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) 780M (0x000015BF) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-3", "steamSharePct": 0.138, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-rx-vega-10-graphics-15d8", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) RX Vega 10 Graphics", "architecture": "gcn-5", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) RX Vega 10 Graphics (0x000015D8) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-5", "steamSharePct": 0.122, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-rx-vega-11-graphics-15d8", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) RX Vega 11 Graphics", "architecture": "gcn-5", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) RX Vega 11 Graphics (0x000015D8) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-5", "steamSharePct": 0.114, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-660m-1681", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon(TM) 660M", "architecture": "rdna-2", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon(TM) 660M (0x00001681) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-2", "steamSharePct": 0.11, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "windows-amd-radeon-graphics-1901", "platform": "windows", "vendor": "AMD", "name": "AMD Radeon (TM) Graphics", "architecture": "rdna-3", "segment": "apu", "tier": "integrated", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, AMD Radeon (TM) Graphics (0x00001901) Direct3D11 vs_5_0 ps_5_0, D3D11)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-3", "steamSharePct": 0.107, "capabilityProfile": "d3d-amd", "sourceNote": "web3dsurvey WebGL2 Windows 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-intel-uhd-graphics-630", "platform": "macos", "vendor": "Intel", "name": "Intel(R) UHD Graphics 630", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, ANGLE Metal Renderer: Intel(R) UHD Graphics 630, Unspecified Version)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 1.838, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-intel-iris-plus-graphics", "platform": "macos", "vendor": "Intel", "name": "Intel(R) Iris(TM) Plus Graphics", "family": "Intel Gen11", "architecture": "gen-11", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, ANGLE Metal Renderer: Intel(R) Iris(TM) Plus Graphics, Unspecified Version)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-11", "steamSharePct": 0.868, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-intel-iris-plus-graphics-645", "platform": "macos", "vendor": "Intel", "name": "Intel(R) Iris(TM) Plus Graphics 645", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, ANGLE Metal Renderer: Intel(R) Iris(TM) Plus Graphics 645, Unspecified Version)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.423, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-intel-iris-plus-graphics-655", "platform": "macos", "vendor": "Intel", "name": "Intel(R) Iris(TM) Plus Graphics 655", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, ANGLE Metal Renderer: Intel(R) Iris(TM) Plus Graphics 655, Unspecified Version)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.416, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-intel-iris-plus-graphics-640", "platform": "macos", "vendor": "Intel", "name": "Intel(R) Iris(TM) Plus Graphics 640", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, ANGLE Metal Renderer: Intel(R) Iris(TM) Plus Graphics 640, Unspecified Version)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.321, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-5300", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 5300", "architecture": "rdna-1", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 5300, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-1", "steamSharePct": 0.184, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-intel-hd-graphics-630", "platform": "macos", "vendor": "Intel", "name": "Intel(R) HD Graphics 630", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, ANGLE Metal Renderer: Intel(R) HD Graphics 630, Unspecified Version)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.178, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-5500-xt", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 5500 XT", "architecture": "rdna-1", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 5500 XT, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-1", "steamSharePct": 0.13, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-570x", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 570X", "architecture": "gcn-4", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 570X, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.13, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-intel-uhd-graphics-617", "platform": "macos", "vendor": "Intel", "name": "Intel(R) UHD Graphics 617", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, ANGLE Metal Renderer: Intel(R) UHD Graphics 617, Unspecified Version)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.119, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-570", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 570", "architecture": "gcn-4", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 570, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.107, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-intel-iris-plus-graphics-650", "platform": "macos", "vendor": "Intel", "name": "Intel(R) Iris(TM) Plus Graphics 650", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, ANGLE Metal Renderer: Intel(R) Iris(TM) Plus Graphics 650, Unspecified Version)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.095, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-555", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 555", "architecture": "gcn-4", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 555, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.095, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-580x", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 580X", "architecture": "gcn-4", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 580X, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.095, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-intel-hd-graphics-530", "platform": "macos", "vendor": "Intel", "name": "Intel(R) HD Graphics 530", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, ANGLE Metal Renderer: Intel(R) HD Graphics 530, Unspecified Version)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.089, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-575x", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 575X", "architecture": "gcn-4", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 575X, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.083, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-r9-m390", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon R9 M390", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon R9 M390, Unspecified Version)", "steamSharePct": 0.059, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-5700-xt", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 5700 XT", "architecture": "rdna-1", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 5700 XT, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-1", "steamSharePct": 0.053, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-560x", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 560X", "architecture": "gcn-4", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 560X, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.053, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-intel-iris-graphics-550", "platform": "macos", "vendor": "Intel", "name": "Intel(R) Iris(TM) Graphics 550", "family": "Intel Gen9", "architecture": "gen-9", "segment": "integrated", "tier": "integrated", "webglVendor": "Google Inc. (Intel)", "webglRenderer": "ANGLE (Intel, ANGLE Metal Renderer: Intel(R) Iris(TM) Graphics 550, Unspecified Version)", "webgpuVendor": "intel", "webgpuArchitecture": "gen-9", "steamSharePct": 0.048, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-575", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 575", "architecture": "gcn-4", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 575, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.042, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-580", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 580", "architecture": "gcn-4", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 580, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.042, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-r9-m380", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon R9 M380", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon R9 M380, Unspecified Version)", "steamSharePct": 0.036, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-hd-firepro-d500", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon HD - FirePro D500", "segment": "workstation", "tier": "workstation", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon HD - FirePro D500, Unspecified Version)", "steamSharePct": 0.036, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-560", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 560", "architecture": "gcn-4", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 560, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-4", "steamSharePct": 0.036, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-vega-48", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro Vega 48", "architecture": "gcn-5", "segment": "desktop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro Vega 48, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-5", "steamSharePct": 0.024, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-vega-56", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro Vega 56", "architecture": "gcn-5", "segment": "workstation", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro Vega 56, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-5", "steamSharePct": 0.024, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-hd-firepro-d300", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon HD - FirePro D300", "segment": "workstation", "tier": "workstation", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon HD - FirePro D300, Unspecified Version)", "steamSharePct": 0.018, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-r9-m395", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon R9 M395", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon R9 M395, Unspecified Version)", "steamSharePct": 0.012, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-r9-m395x", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon R9 M395X", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon R9 M395X, Unspecified Version)", "steamSharePct": 0.012, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-5300m", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro 5300M", "architecture": "rdna-1", "segment": "laptop", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro 5300M, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "rdna-1", "steamSharePct": 0.012, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-amd-radeon-pro-vega-64", "platform": "macos", "vendor": "AMD", "name": "AMD Radeon Pro Vega 64", "architecture": "gcn-5", "segment": "workstation", "tier": "mid", "webglVendor": "Google Inc. (AMD)", "webglRenderer": "ANGLE (AMD, ANGLE Metal Renderer: AMD Radeon Pro Vega 64, Unspecified Version)", "webgpuVendor": "amd", "webgpuArchitecture": "gcn-5", "steamSharePct": 0.012, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11"},
  {"gpuId": "macos-apple-m5-pro", "platform": "macos", "vendor": "Apple", "name": "Apple M5 Pro", "family": "Apple M5", "architecture": "apple-silicon", "segment": "both", "tier": "apple", "webglVendor": "Google Inc. (Apple)", "webglRenderer": "ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)", "webgpuVendor": "apple", "webgpuArchitecture": "metal-3", "steamSharePct": 5.123, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11", "releaseYear": 2026, "chipCores": [15, 18], "chipMemoryGib": [16, 32]},
  {"gpuId": "macos-apple-m5-max", "platform": "macos", "vendor": "Apple", "name": "Apple M5 Max", "family": "Apple M5", "architecture": "apple-silicon", "segment": "both", "tier": "apple", "webglVendor": "Google Inc. (Apple)", "webglRenderer": "ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Max, Unspecified Version)", "webgpuVendor": "apple", "webgpuArchitecture": "metal-3", "steamSharePct": 1.495, "sourceNote": "web3dsurvey WebGL2 Mac OS 2026-11-27", "status": "active", "evidence": "observed", "shareMonth": "2026-11", "releaseYear": 2026, "chipCores": [18], "chipMemoryGib": [32]}
]

/** [gpuId, 份额]：份额为 null 的不进随机池。 */
const shares: [string, number | null][] = [
  ["windows-amd-radeon-760m-graphics", null],
  ["windows-amd-radeon-780m-graphics", 0.958],
  ["windows-amd-radeon-pro-5500m", null],
  ["windows-amd-radeon-pro-wx-3100", null],
  ["windows-amd-radeon-rx-5600-xt", null],
  ["windows-amd-radeon-rx-5700", null],
  ["windows-amd-radeon-rx-5700-xt", 0.112],
  ["windows-amd-radeon-rx-6600", 0.29],
  ["windows-amd-radeon-rx-6600-xt", null],
  ["windows-amd-radeon-rx-6650-xt", null],
  ["windows-amd-radeon-rx-6700-xt", 0.157],
  ["windows-amd-radeon-rx-6750-xt", null],
  ["windows-amd-radeon-rx-6800", null],
  ["windows-amd-radeon-rx-6800-xt", null],
  ["windows-amd-radeon-rx-6900-xt", null],
  ["windows-amd-radeon-rx-6950-xt", null],
  ["windows-amd-radeon-rx-7600", 0.153],
  ["windows-amd-radeon-rx-7600-xt", null],
  ["windows-amd-radeon-rx-7700-xt", null],
  ["windows-amd-radeon-rx-7800-xt", null],
  ["windows-amd-radeon-rx-7900-xt", null],
  ["windows-amd-radeon-rx-7900-xtx", null],
  ["windows-amd-radeon-rx-9060-xt", 0.234],
  ["windows-amd-radeon-rx-9070", null],
  ["windows-amd-radeon-rx-9070-gre", null],
  ["windows-amd-radeon-rx-9070-xt", 0.258],
  ["windows-amd-radeon-rx-vega-56", null],
  ["windows-amd-radeon-rx-vega-64", null],
  ["windows-amd-radeon-680m", 0.11],
  ["windows-amd-radeon-8060s-graphics", null],
  ["windows-amd-radeon-880m-graphics", null],
  ["windows-amd-radeon-890m-graphics", 0.196],
  ["windows-amd-radeon-graphics", 1.287],
  ["windows-amd-radeon-graphics-0x13c0", 0.148],
  ["windows-amd-radeon-vega-11-graphics", null],
  ["windows-amd-radeon-vega-8-graphics", 0.468],
  ["windows-amd-radeon-rx-470-graphics", null],
  ["windows-amd-radeon-rx-480-graphics", null],
  ["windows-amd-radeon-550", null],
  ["windows-amd-radeon-rx-5500-xt", null],
  ["windows-amd-radeon-rx-560-series", null],
  ["windows-amd-radeon-rx-570-series", 0.174],
  ["windows-amd-radeon-rx-580-series", 0.305],
  ["windows-amd-radeon-rx-590-series", null],
  ["windows-intel-arc-130v-gpu-16gb", null],
  ["windows-intel-arc-140v-gpu-16gb", 0.553],
  ["windows-intel-arc-a380-graphics", null],
  ["windows-intel-arc-a750-graphics", null],
  ["windows-intel-arc-a770-graphics", null],
  ["windows-intel-arc-b580-graphics", null],
  ["windows-intel-graphics", 0.803],
  ["windows-intel-hd-graphics-4000", 0.432],
  ["windows-intel-hd-graphics-4600", 0.89],
  ["windows-intel-hd-graphics-530", 0.965],
  ["windows-intel-hd-graphics-620", 1.106],
  ["windows-intel-hd-graphics-630", 0.351],
  ["windows-intel-iris-plus-graphics", null],
  ["windows-intel-iris-plus-graphics-640", null],
  ["windows-intel-iris-plus-graphics-655", null],
  ["windows-intel-iris-xe-graphics", 5.195],
  ["windows-intel-uhd-graphics", 0.951],
  ["windows-intel-uhd-graphics-620", 1.437],
  ["windows-intel-uhd-graphics-630", 1.369],
  ["windows-intel-uhd-graphics-730", null],
  ["windows-intel-uhd-graphics-750", null],
  ["windows-intel-uhd-graphics-770", 1.518],
  ["windows-nvidia-geforce-gtx-1050", null],
  ["windows-nvidia-geforce-gtx-1050-ti", 0.669],
  ["windows-nvidia-geforce-gtx-1060-3gb", null],
  ["windows-nvidia-geforce-gtx-1060-6gb", 0.454],
  ["windows-nvidia-geforce-gtx-1070", 0.3],
  ["windows-nvidia-geforce-gtx-1070-ti", null],
  ["windows-nvidia-geforce-gtx-1080", null],
  ["windows-nvidia-geforce-gtx-1080-ti", null],
  ["windows-nvidia-geforce-gtx-1650", 0.515],
  ["windows-nvidia-geforce-gtx-1650-super", null],
  ["windows-nvidia-geforce-gtx-1660", 0.318],
  ["windows-nvidia-geforce-gtx-1660-super", 0.735],
  ["windows-nvidia-geforce-gtx-1660-ti", null],
  ["windows-nvidia-geforce-rtx-2060", null],
  ["windows-nvidia-geforce-rtx-2060-super", 0.37],
  ["windows-nvidia-geforce-rtx-2070", null],
  ["windows-nvidia-geforce-rtx-2070-super", 0.286],
  ["windows-nvidia-geforce-rtx-2080", null],
  ["windows-nvidia-geforce-rtx-2080-super", null],
  ["windows-nvidia-geforce-rtx-2080-ti", null],
  ["windows-nvidia-geforce-rtx-3050", 0.328],
  ["windows-nvidia-geforce-rtx-3050-laptop-gpu", null],
  ["windows-nvidia-geforce-rtx-3060", 2.059],
  ["windows-nvidia-geforce-rtx-3060-laptop-gpu", 0.417],
  ["windows-nvidia-geforce-rtx-3060-ti", 0.711],
  ["windows-nvidia-geforce-rtx-3070", 0.463],
  ["windows-nvidia-geforce-rtx-3070-laptop-gpu", null],
  ["windows-nvidia-geforce-rtx-3070-ti", null],
  ["windows-nvidia-geforce-rtx-3080", 0.435],
  ["windows-nvidia-geforce-rtx-3080-ti", 0.323],
  ["windows-nvidia-geforce-rtx-3090", 0.576],
  ["windows-nvidia-geforce-rtx-3090-ti", null],
  ["windows-nvidia-geforce-rtx-4060", 1.47],
  ["windows-nvidia-geforce-rtx-4060-laptop-gpu", 1.025],
  ["windows-nvidia-geforce-rtx-4060-ti", null],
  ["windows-nvidia-geforce-rtx-4070", 0.646],
  ["windows-nvidia-geforce-rtx-4070-laptop-gpu", 0.342],
  ["windows-nvidia-geforce-rtx-4070-super", 0.58],
  ["windows-nvidia-geforce-rtx-4070-ti", 0.454],
  ["windows-nvidia-geforce-rtx-4070-ti-super", 0.426],
  ["windows-nvidia-geforce-rtx-4080", 0.374],
  ["windows-nvidia-geforce-rtx-4080-laptop-gpu", null],
  ["windows-nvidia-geforce-rtx-4080-super", 0.374],
  ["windows-nvidia-geforce-rtx-4090", 0.782],
  ["windows-nvidia-geforce-rtx-4090-laptop-gpu", null],
  ["windows-nvidia-geforce-rtx-5050", null],
  ["windows-nvidia-geforce-rtx-5060", null],
  ["windows-nvidia-geforce-rtx-5060-ti", 1.03],
  ["windows-nvidia-geforce-rtx-5070", 0.955],
  ["windows-nvidia-geforce-rtx-5070-ti", 0.861],
  ["windows-nvidia-geforce-rtx-5080", 0.721],
  ["windows-nvidia-geforce-rtx-5090", 0.449],
  ["windows-nvidia-geforce-rtx-5090-laptop-gpu", null],
  ["windows-nvidia-rtx-a2000", null],
  ["windows-nvidia-rtx-a4000", null],
  ["windows-nvidia-rtx-a5000", null],
  ["windows-nvidia-t1000", null],
  ["windows-nvidia-t600", null],
  ["macos-apple-m4", 15.834],
  ["macos-apple-m1", 11.618],
  ["macos-apple-m5", 8.948],
  ["macos-apple-m1-pro", 8.865],
  ["macos-apple-m2", 8.463],
  ["macos-apple-m4-pro", 8.412],
  ["macos-apple-m3", 6.103],
  ["macos-apple-m3-pro", 5.412],
  ["macos-apple-m2-pro", 3.804],
  ["macos-apple-m1-max", 3.185],
  ["macos-apple-m4-max", 2.917],
  ["macos-apple-m3-max", 2.072],
  ["macos-apple-m2-max", 2.051],
  ["macos-apple-m1-ultra", null],
  ["macos-apple-m2-ultra", null],
  ["macos-apple-m3-ultra", null],
  ["linux-amd-radeon-680m-rembrandt", 0.727],
  ["linux-amd-radeon-760m-graphics-phoenix", 0.464],
  ["linux-amd-radeon-780m-graphics-phoenix", 5.603],
  ["linux-amd-radeon-8060s-graphics-strix-halo", 0.464],
  ["linux-amd-radeon-860m-graphics-krackan1", 0.666],
  ["linux-amd-radeon-880m-graphics-strix1", 0.402],
  ["linux-amd-radeon-890m-graphics-strix1", 1.393],
  ["linux-amd-radeon-graphics-renoir", 9.318],
  ["linux-amd-radeon-rx-6500-xt-navi24", 0.604],
  ["linux-amd-radeon-rx-6600-navi23", 0.604],
  ["linux-amd-radeon-rx-7600-navi33", 0.341],
  ["linux-amd-radeon-rx-7800-xt-navi32", 0.341],
  ["linux-amd-radeon-rx-9060-xt-gfx1200", 0.526],
  ["linux-amd-radeon-rx-9070-xt-gfx1201", 0.929],
  ["linux-amd-radeon-vega-8-graphics-raven", 0.805],
  ["linux-intel-arc-graphics-mtl", 2.134],
  ["linux-intel-graphics-adl-gt2", 4.873],
  ["linux-intel-graphics-adl-s-gt1", 2.846],
  ["linux-intel-graphics-arl", 2.673],
  ["linux-intel-graphics-mtl", 2.199],
  ["linux-intel-graphics-rpl-p", 4.096],
  ["linux-intel-graphics-rpl-s", 3.665],
  ["linux-intel-hd-graphics-4600-hsw-gt2", 1.315],
  ["linux-intel-hd-graphics-5500-bdw-gt2", 1.25],
  ["linux-intel-hd-graphics-620-kbl-gt2", 1.315],
  ["linux-intel-hd-graphics-630-kbl-gt2", 2.566],
  ["linux-intel-iris-xe-graphics-adl-gt2", 4.765],
  ["linux-intel-iris-xe-graphics-rpl-p", 1.315],
  ["linux-intel-iris-xe-graphics-rpl-u", 1.25],
  ["linux-intel-iris-xe-graphics-tgl-gt2", 3.73],
  ["linux-intel-uhd-graphics-cml-gt2", 4.053],
  ["linux-intel-uhd-graphics-620-kbl-gt2", 2.63],
  ["linux-intel-uhd-graphics-620-whl-gt2", 1.854],
  ["linux-intel-uhd-graphics-630-cfl-gt2", 4.657],
  ["linux-intel-uhd-graphics-630-cml-gt2", 1.315],
  ["linux-intel-uhd-graphics-730-adl-s-gt1", 1.315],
  ["linux-nvidia-geforce-gtx-1050", 0.804],
  ["linux-nvidia-geforce-gtx-1060-6gb", 0.514],
  ["linux-nvidia-geforce-gtx-1650", 1.624],
  ["linux-nvidia-geforce-gtx-1660-super", 0.514],
  ["linux-nvidia-geforce-gtx-1660-ti", 0.595],
  ["linux-nvidia-geforce-rtx-3060", 3.617],
  ["linux-nvidia-geforce-rtx-3060-ti", 0.659],
  ["linux-nvidia-geforce-rtx-3070", 0.884],
  ["linux-nvidia-geforce-rtx-3080", 0.659],
  ["linux-nvidia-geforce-rtx-3090", 0.804],
  ["linux-nvidia-geforce-rtx-4050-laptop-gpu", 0.514],
  ["linux-nvidia-geforce-rtx-4060", 0.884],
  ["linux-nvidia-geforce-rtx-4060-laptop-gpu", 1.174],
  ["linux-nvidia-geforce-rtx-4060-ti", 1.624],
  ["linux-nvidia-geforce-rtx-4070", 0.804],
  ["linux-nvidia-geforce-rtx-4090", 2.588],
  ["linux-nvidia-geforce-rtx-5070-ti", 0.739],
  ["linux-nvidia-geforce-rtx-5080", 1.254],
  ["linux-nvidia-geforce-rtx-5090", 0.739]
]

const spellings: [string, string][] = [
  ['gen-12-lp', 'gen-12lp'],
  ['gen-12-hp', 'gen-12hp'],
  ['xe-2-lpg', 'xe-2lpg'],
  ['xe-2-hpg', 'xe-2hpg'],
]

export async function up({ db }: MigrateUpArgs): Promise<void> {
  for (const [wrong, right] of spellings)
    await db.execute(sql`UPDATE fingerprint_gpus SET webgpu_architecture = ${right} WHERE platform = 'windows' AND webgpu_architecture = ${wrong}`)
  for (const [gpuId, share] of shares)
    await db.execute(sql`UPDATE fingerprint_gpus SET steam_share_pct = ${share}, share_month = '2026-11' WHERE gpu_id = ${gpuId}`)
  for (const row of seeds) {
    await db.execute(sql`
      INSERT INTO fingerprint_gpus (
        status, gpu_id, platform, vendor, name, family, architecture, segment, tier, evidence,
        webgl_vendor, webgl_renderer, webgpu_vendor, webgpu_architecture, chip_cores, chip_memory_gib,
        steam_share_pct, share_month, capability_profile, release_year, source_note
      ) VALUES (
        ${row.status}::enum_fingerprint_gpus_status, ${row.gpuId}, ${row.platform}::enum_fingerprint_gpus_platform,
        ${row.vendor}, ${row.name}, ${row.family ?? null}, ${row.architecture ?? null},
        ${row.segment}::enum_fingerprint_gpus_segment, ${row.tier}::enum_fingerprint_gpus_tier,
        ${row.evidence}::enum_fingerprint_gpus_evidence,
        ${row.webglVendor}, ${row.webglRenderer}, ${row.webgpuVendor ?? null}, ${row.webgpuArchitecture ?? null},
        ${row.chipCores ? JSON.stringify(row.chipCores) : null}::jsonb, ${row.chipMemoryGib ? JSON.stringify(row.chipMemoryGib) : null}::jsonb,
        ${row.steamSharePct}, ${row.shareMonth}, ${row.capabilityProfile ?? null}, ${row.releaseYear ?? null}, ${row.sourceNote}
      ) ON CONFLICT DO NOTHING
    `)
  }
  // 生产库先手工导入过这批数据，Intel Mac 的行当时是候选（旧版 Web 不按客户端能力过滤，会把它们下发给 Apple 芯片的内核）；
  // 这个版本的 Web 才按 `intelMac` 过滤，部署后启用。
  await db.execute(sql`UPDATE fingerprint_gpus SET status = 'active' WHERE platform = 'macos' AND vendor <> 'Apple' AND status = 'candidate' AND source_note = 'web3dsurvey WebGL2 Mac OS 2026-11-27'`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261127_100000_gpu_survey_refresh' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  for (const row of seeds) await db.execute(sql`DELETE FROM fingerprint_gpus WHERE gpu_id = ${row.gpuId}`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261125_110000_vision_model' WHERE id = 1`)
}
