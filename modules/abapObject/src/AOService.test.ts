import { type ADTClient, type NodeStructure } from "abap-adt-api"
import { AOService } from "./AOService"

test("a rebuild is not answered by a pending ordinary request", async () => {
  const empty: NodeStructure = { nodes: [], categories: [], objectTypes: [] }
  const nodeContents = vi.fn(async () => empty)
  const service = new AOService({ statelessClone: { nodeContents } } as unknown as ADTClient)

  await Promise.all([
    service.nodeContents("DEVC/K", "ZPACKAGE"),
    service.nodeContents("DEVC/K", "ZPACKAGE"),
    service.nodeContents("DEVC/K", "ZPACKAGE", undefined, undefined, true)
  ])

  expect(nodeContents).toHaveBeenCalledTimes(2)
  expect(nodeContents).toHaveBeenLastCalledWith(
    "DEVC/K",
    "ZPACKAGE",
    undefined,
    undefined,
    true,
    undefined
  )
})
