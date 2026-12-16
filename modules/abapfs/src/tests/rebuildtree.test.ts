import { type Node, type NodeStructure, type PathStep } from "abap-adt-api"
import { type AbapFsService } from "../AFsService"
import { isAbapFolder } from "../abapFolder"
import { createRoot } from "../root"

const INCLUDES = "/$TMP/Source Code Library/Includes"
const uriOf = (name: string) => `/sap/bc/adt/programs/includes/${name.toLowerCase()}`

const step = (type: string, name: string, uri: string): PathStep => ({
  "adtcore:type": type,
  "adtcore:name": name,
  "adtcore:uri": uri,
  "projectexplorer:category": ""
})

const include = (name: string): Node => ({
  OBJECT_TYPE: "PROG/I",
  OBJECT_NAME: name,
  OBJECT_URI: uriOf(name),
  EXPANDABLE: "",
  TECH_NAME: name,
  OBJECT_VIT_URI: ""
})

const listing = (...names: string[]): NodeStructure => ({
  nodes: names.map(include),
  categories: [{ CATEGORY: "source_library", CATEGORY_LABEL: "Source Code Library" }],
  objectTypes: [
    {
      OBJECT_TYPE: "PROG/I",
      CATEGORY_TAG: "source_library",
      OBJECT_TYPE_LABEL: "Includes",
      NODE_ID: "000001"
    }
  ]
})

/** SAP keeps returning a stale object list until asked to rebuild it */
const setup = () => {
  let tmp = listing("ZOLD")
  const nodeContents = vi.fn(
    async (_type: string, name: string, _owner?: string, _parents?: number[], rebuild = false) => {
      if (name !== "$TMP") return listing()
      if (rebuild) tmp = listing("ZOLD", "ZNEW")
      return tmp
    }
  )
  const service = {
    user: "ME",
    nodeContents,
    objectPath: vi.fn(async (uri: string) => [
      step("DEVC/K", "$TMP", "/sap/bc/adt/packages/%24tmp"),
      step("PROG/I", uri.replace(/.*\//, "").toUpperCase(), uri)
    ]),
    objectStructure: vi.fn(async () => ({ metaData: { "adtcore:responsible": "ME" }, links: [] }))
  }
  const root = createRoot("dev", service as unknown as AbapFsService)
  const rebuilds = () => nodeContents.mock.calls.filter(call => call[4])
  return { root, rebuilds }
}

const tmpFolder = (root: ReturnType<typeof createRoot>, path = "/$TMP") => {
  const folder = root.getNode(path)
  if (!isAbapFolder(folder)) throw new Error(`${path} should be an ABAP folder`)
  return folder
}

describe("stale SAP object lists", () => {
  test("an ordinary refresh does not rebuild the object list", async () => {
    const { root, rebuilds } = setup()

    await tmpFolder(root).refresh()

    expect(root.getNode(`${INCLUDES}/ZOLD.prog.abap`)).toBeDefined()
    expect(root.getNode(`${INCLUDES}/ZNEW.prog.abap`)).toBeUndefined()
    expect(rebuilds()).toHaveLength(0)
  })

  test("a rebuilding refresh shows the missing include", async () => {
    const { root, rebuilds } = setup()

    await tmpFolder(root).refresh(true)

    expect(root.getNode(`${INCLUDES}/ZNEW.prog.abap`)).toBeDefined()
    expect(rebuilds()).toHaveLength(1)
  })

  test("looking up a missing object does not rebuild the list", async () => {
    const { root, rebuilds } = setup()

    expect(await root.findByAdtUri(uriOf("ZNEW"), true)).toBeUndefined()
    expect(rebuilds()).toHaveLength(0)
  })

  test("never rebuilds the whole system library", async () => {
    const { root, rebuilds } = setup()

    await tmpFolder(root, "/System Library").refresh(true)

    expect(rebuilds()).toHaveLength(0)
  })
})
