import { afterEach, expect, test, vi } from 'vitest'

// vi.hoisted: vi.mock is hoisted above plain declarations, so its factory can't use them.
const { closeMock } = vi.hoisted(() => ({ closeMock: vi.fn<() => Promise<void>>() }))

vi.mock('mongodb', () => ({
  MongoClient: class {
    connect = () => Promise.resolve(this)
    close = closeMock
  },
}))

const { createMongoDbClient } = await import('../index')

afterEach(() => {
  vi.restoreAllMocks()
  closeMock.mockReset()
})

test('close resolves and logs when the driver fails to close', async () => {
  const error = new Error('close failed')
  closeMock.mockRejectedValue(error)
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

  const dbClient = await createMongoDbClient({ connectionString: 'mongodb://localhost' })
  await expect(dbClient.close()).resolves.toBeUndefined()

  expect(closeMock).toHaveBeenCalledOnce()
  expect(consoleError).toHaveBeenCalledWith('Failed to close the MongoDB client:', error)
})

test('a failing close in `finally` keeps the value the caller returned', async () => {
  closeMock.mockRejectedValue(new Error('close failed'))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)

  const dbClient = await createMongoDbClient({ connectionString: 'mongodb://localhost' })
  const run = async (): Promise<string> => {
    try {
      return await Promise.resolve('response')
    } finally {
      await dbClient.close()
    }
  }

  await expect(run()).resolves.toBe('response')
})
