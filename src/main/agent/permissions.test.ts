import { describe, expect, it } from 'vitest'
import { interruptControlRequest, permissionControlResponse } from './permissions'

describe('permission replies', () => {
  it('allows, remembers suggestions, and denies with a message', () => {
    const allow = JSON.parse(permissionControlResponse('req_1', { allow: true }, { command: 'ls' }))
    expect(allow).toEqual({
      type: 'control_response',
      response: { subtype: 'success', request_id: 'req_1', response: { behavior: 'allow', updatedInput: { command: 'ls' } } }
    })
    const remember = JSON.parse(
      permissionControlResponse('req_2', { allow: true, remember: true }, { file_path: 'a.py' }, [{ type: 'setMode', mode: 'acceptEdits' }])
    )
    expect(remember.response.response.updatedPermissions).toEqual([{ type: 'setMode', mode: 'acceptEdits' }])
    const deny = JSON.parse(permissionControlResponse('req_3', { allow: false, message: 'no' }, {}))
    expect(deny.response.response).toEqual({ behavior: 'deny', message: 'no' })
  })

  it('interrupt is a control_request', () => {
    const line = JSON.parse(interruptControlRequest('int-1').line)
    expect(line).toEqual({ type: 'control_request', request_id: 'int-1', request: { subtype: 'interrupt' } })
  })
})
