import { type Node, type NodeObjectType, type NodeStructure, type PathStep } from "abap-adt-api"
import { type AbapFsService } from "../AFsService"
import { isAbapFile } from "../abapFile"
import { createRoot, type Root } from "../root"

const PKG_URI = "/sap/bc/adt/repository/nodestructure"
const PROG_URI = "/sap/bc/adt/programs/programs/zfoo"
const INCL_URI = "/sap/bc/adt/programs/includes/zfoo_top"
const OTHER_URI = "/sap/bc/adt/programs/includes/zother"
const INCLUDES = "/$TMP/Source Code Library/Includes"

const step = (type: string, name: string, uri: string): PathStep => ({
  "adtcore:type": type,
  "adtcore:name": name,
  "adtcore:uri": uri,
  "projectexplorer:category": ""
})

const node = (type: string, name: string, uri: string, expandable = ""): Node => ({
  OBJECT_TYPE: type,
  OBJECT_NAME: name,
  OBJECT_URI: uri,
  EXPANDABLE: expandable,
  TECH_NAME: name,
  OBJECT_VIT_URI: ""
})

const TYPES: NodeObjectType[] = [
  {
    OBJECT_TYPE: "PROG/P",
    CATEGORY_TAG: "source_library",
    OBJECT_TYPE_LABEL: "Programs",
    NODE_ID: "000001"
  },
  {
    OBJECT_TYPE: "PROG/I",
    CATEGORY_TAG: "source_library",
    OBJECT_TYPE_LABEL: "Includes",
    NODE_ID: "000002"
  }
]

/** like SAP, only lists the object types present in the package */
const listing = (...nodes: Node[]): NodeStructure => ({
  nodes,
  categories: [{ CATEGORY: "source_library", CATEGORY_LABEL: "Source Code Library" }],
  objectTypes: TYPES.filter(t => nodes.some(n => n.OBJECT_TYPE === t.OBJECT_TYPE))
})

const createService = (steps: PathStep[], tmp: { contents: NodeStructure; includes?: Node[] }) =>
  ({
    user: "ME",
    objectPath: vi.fn(async () => steps.map(s => ({ ...s }))),
    nodeContents: vi.fn(async (_type: string, name: string) =>
      name === "$TMP" ? tmp.contents : listing()
    ),
    packageIncludes: vi.fn(async (name: string) => (name === "$TMP" ? tmp.includes || [] : [])),
    objectStructure: vi.fn(async () => ({
      metaData: { "adtcore:responsible": "ME", "adtcore:changedAt": 0 },
      links: []
    }))
  }) as unknown as AbapFsService

const rootWith = (steps: PathStep[], ...nodes: Node[]) =>
  createRoot("dev", createService(steps, { contents: listing(...nodes) }))

const includeCount = (root: Root) =>
  [...root.expandPath()].filter(i => isAbapFile(i.file) && i.file.object.path === INCL_URI).length

const TMP = step("DEVC/K", "$TMP", PKG_URI)
const PROG = step("PROG/P", "ZFOO", PROG_URI)
const INCL = step("PROG/I", "ZFOO_TOP", INCL_URI)
const OTHER = node("PROG/I", "ZOTHER", OTHER_URI)

describe("package listing", () => {
  test("shows includes SAP's node structure leaves out in the includes folder", async () => {
    const newInclude = node("PROG/I", "ZFOO_TOP", INCL_URI)
    const root = createRoot(
      "dev",
      createService([], { contents: listing(OTHER), includes: [OTHER, newInclude] })
    )

    const file = await root.getNodeAsync(`${INCLUDES}/ZFOO_TOP.prog.abap`)

    expect(isAbapFile(file) && file.object.path).toBe(INCL_URI)
    expect(includeCount(root)).toBe(1)
  })
})

describe("findByAdtUri for program includes", () => {
  test("resolves an include listed in the package", async () => {
    const root = rootWith([TMP, INCL], node("PROG/I", "ZFOO_TOP", INCL_URI))

    const found = await root.findByAdtUri(INCL_URI, true)

    expect(found?.path).toBe(`${INCLUDES}/ZFOO_TOP.prog.abap`)
    expect(isAbapFile(found?.file) && found.file.object.name).toBe("ZFOO_TOP")
  })

  test("puts a new include missing from the listing with the other includes", async () => {
    const root = rootWith([TMP, INCL], OTHER)

    const found = await root.findByAdtUri(INCL_URI, true)

    expect(found?.path).toBe(`${INCLUDES}/ZFOO_TOP.prog.abap`)
    expect(isAbapFile(found?.file) && found.file.object.path).toBe(INCL_URI)
    expect(root.getNode(found!.path)).toBe(found?.file)
  })

  test("puts an include reached through its main program with the other includes", async () => {
    const root = rootWith([TMP, PROG, INCL], node("PROG/P", "ZFOO", PROG_URI, "X"), OTHER)

    const found = await root.findByAdtUri(INCL_URI, true)

    expect(found?.path).toBe(`${INCLUDES}/ZFOO_TOP.prog.abap`)
    expect(isAbapFile(found?.file) && found.file.object.type).toBe("PROG/I")
  })

  test("falls back to the main program folder when the package has no includes folder", async () => {
    const root = rootWith([TMP, PROG, INCL], node("PROG/P", "ZFOO", PROG_URI, "X"))

    const found = await root.findByAdtUri(INCL_URI, true)

    expect(found?.path).toBe("/$TMP/Source Code Library/Programs/ZFOO/ZFOO_TOP.prog.abap")
    expect(root.getNode(found!.path)).toBe(found?.file)
  })

  test("falls back to the package when it has no includes folder", async () => {
    const root = rootWith([TMP, INCL])

    const found = await root.findByAdtUri(INCL_URI, true)

    expect(found?.path).toBe("/$TMP/ZFOO_TOP.prog.abap")
    expect(isAbapFile(found?.file) && found.file.object.path).toBe(INCL_URI)
  })

  test("never returns the main program when the include is requested", async () => {
    const root = rootWith([TMP, PROG, INCL], node("PROG/P", "ZFOO", PROG_URI))

    const found = await root.findByAdtUri(INCL_URI, true)

    expect(isAbapFile(found?.file) && found.file.object.name).toBe("ZFOO_TOP")
    expect(found?.path).toBe("/$TMP/Source Code Library/Programs/ZFOO_TOP.prog.abap")
  })

  test("keeps a single include once the package listing catches up", async () => {
    const tmp = { contents: listing(OTHER) }
    const root = createRoot("dev", createService([TMP, INCL], tmp))
    const found = await root.findByAdtUri(INCL_URI, true)

    tmp.contents = listing(OTHER, node("PROG/I", "ZFOO_TOP", INCL_URI))
    const pkg = await root.getNodeAsync("/$TMP")
    await (pkg as any).refresh()

    expect(await root.getNodeAsync(found!.path)).toBe(found?.file)
    expect(includeCount(root)).toBe(1)
  })

  test("keeps the include reachable after its folder is refreshed", async () => {
    const root = rootWith([TMP, PROG, INCL], node("PROG/P", "ZFOO", PROG_URI, "X"))
    const found = await root.findByAdtUri(INCL_URI, true)

    const pkg = await root.getNodeAsync("/$TMP")
    await (pkg as any).refresh()

    expect(await root.getNodeAsync(found!.path)).toBe(found?.file)
  })

  test("still resolves the main program itself", async () => {
    const root = rootWith([TMP, PROG], node("PROG/P", "ZFOO", PROG_URI))

    const found = await root.findByAdtUri(PROG_URI, true)

    expect(found?.path).toBe("/$TMP/Source Code Library/Programs/ZFOO.prog.abap")
  })
})
