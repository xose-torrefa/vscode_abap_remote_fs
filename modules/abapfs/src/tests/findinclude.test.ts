import { type Node, type NodeStructure, type PathStep } from "abap-adt-api"
import { type AbapFsService } from "../AFsService"
import { isAbapFile } from "../abapFile"
import { createRoot } from "../root"

const PKG_URI = "/sap/bc/adt/repository/nodestructure"
const PROG_URI = "/sap/bc/adt/programs/programs/zfoo"
const INCL_URI = "/sap/bc/adt/programs/includes/zfoo_top"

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

const listing = (...nodes: Node[]): NodeStructure => ({
  nodes,
  categories: [{ CATEGORY: "source_library", CATEGORY_LABEL: "Source Code Library" }],
  objectTypes: [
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
})

const createService = (steps: PathStep[], tmpContents: NodeStructure) =>
  ({
    user: "ME",
    objectPath: vi.fn(async () => steps.map(s => ({ ...s }))),
    nodeContents: vi.fn(async (_type: string, name: string) =>
      name === "$TMP" ? tmpContents : listing()
    ),
    objectStructure: vi.fn(async () => ({
      metaData: { "adtcore:responsible": "ME", "adtcore:changedAt": 0 },
      links: []
    }))
  }) as unknown as AbapFsService

const TMP = step("DEVC/K", "$TMP", PKG_URI)
const PROG = step("PROG/P", "ZFOO", PROG_URI)
const INCL = step("PROG/I", "ZFOO_TOP", INCL_URI)

describe("findByAdtUri for program includes", () => {
  test("resolves an include listed in the package", async () => {
    const service = createService([TMP, INCL], listing(node("PROG/I", "ZFOO_TOP", INCL_URI)))
    const root = createRoot("dev", service)

    const found = await root.findByAdtUri(INCL_URI, true)

    expect(found?.path).toBe("/$TMP/Source Code Library/Includes/ZFOO_TOP.prog.abap")
    expect(isAbapFile(found?.file) && found.file.object.name).toBe("ZFOO_TOP")
  })

  test("resolves an include whose node path goes through its main program", async () => {
    const service = createService([TMP, PROG, INCL], listing(node("PROG/P", "ZFOO", PROG_URI, "X")))
    const root = createRoot("dev", service)

    const found = await root.findByAdtUri(INCL_URI, true)

    expect(found?.path).toBe("/$TMP/Source Code Library/Programs/ZFOO/ZFOO_TOP.prog.abap")
    expect(isAbapFile(found?.file) && found.file.object.type).toBe("PROG/I")
    expect(isAbapFile(found?.file) && found.file.object.path).toBe(INCL_URI)
    expect(root.getNode(found!.path)).toBe(found?.file)
  })

  test("never returns the main program when the include is requested", async () => {
    const service = createService([TMP, PROG, INCL], listing(node("PROG/P", "ZFOO", PROG_URI)))
    const root = createRoot("dev", service)

    const found = await root.findByAdtUri(INCL_URI, true)

    expect(isAbapFile(found?.file) && found.file.object.name).toBe("ZFOO_TOP")
    expect(found?.path).toBe("/$TMP/Source Code Library/Programs/ZFOO_TOP.prog.abap")
  })

  test("resolves a new include missing from the package listing", async () => {
    const service = createService([TMP, INCL], listing())
    const root = createRoot("dev", service)

    const found = await root.findByAdtUri(INCL_URI, true)

    expect(found?.path).toBe("/$TMP/ZFOO_TOP.prog.abap")
    expect(isAbapFile(found?.file) && found.file.object.path).toBe(INCL_URI)
  })

  test("keeps the include reachable after its folder is refreshed", async () => {
    const service = createService([TMP, PROG, INCL], listing(node("PROG/P", "ZFOO", PROG_URI, "X")))
    const root = createRoot("dev", service)
    const found = await root.findByAdtUri(INCL_URI, true)

    const tmp = await root.getNodeAsync("/$TMP")
    if (!tmp || !("refresh" in tmp)) throw new Error("$TMP folder expected")
    await (tmp as any).refresh()

    expect(await root.getNodeAsync(found!.path)).toBe(found?.file)
  })

  test("still resolves the main program itself", async () => {
    const service = createService([TMP, PROG], listing(node("PROG/P", "ZFOO", PROG_URI)))
    const root = createRoot("dev", service)

    const found = await root.findByAdtUri(PROG_URI, true)

    expect(found?.path).toBe("/$TMP/Source Code Library/Programs/ZFOO.prog.abap")
  })
})
