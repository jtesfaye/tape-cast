import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolvePython, venvPython } from './pythonPath'

describe('resolvePython', () => {
  it('uses Scripts/python.exe on Windows and bin/python elsewhere', () => {
    expect(venvPython('/repo', 'win32')).toBe(join('/repo', '.venv', 'Scripts', 'python.exe'))
    expect(venvPython('/repo', 'linux')).toBe(join('/repo', '.venv', 'bin', 'python'))
  })

  it('falls back to the other layout when only that one exists, and honors a configured path', () => {
    const win = resolvePython('/repo', null, 'win32', (p) => p === join('/repo', '.venv', 'bin', 'python'))
    expect(win).toBe(join('/repo', '.venv', 'bin', 'python'))
    const linux = resolvePython('/repo', null, 'linux', (p) => p === join('/repo', '.venv', 'Scripts', 'python.exe'))
    expect(linux).toBe(join('/repo', '.venv', 'Scripts', 'python.exe'))
    expect(resolvePython('/repo', 'C:\\Python312\\python.exe', 'win32', () => false)).toBe('C:\\Python312\\python.exe')
  })
})
