import { type AbapFsService } from "./AFsService"
import { create, fromNode, PACKAGE, PACKAGEBASEPATH, TMPPACKAGE } from "abapobject"
import { AbapFolder, isAbapFolder } from "./abapFolder"
import { Folder, isFolder, type PathItem } from "./folder"
import { type Node, type PathStep } from "abap-adt-api"
import { type FileStat } from "vscode"
import { LockManager } from "./lockManager"
import { AbapFile, isAbapFile, isAbapStat } from "./abapFile"

const tag = Symbol("fsRoot")

interface AFItem extends PathItem {
  file: AbapFolder
}
const isAFItem = (i: PathItem): i is AFItem => isAbapFolder(i.file)
const isPackageItem = (i: PathItem): i is AFItem => isAFItem(i) && i.file.object.type === PACKAGE

export const TMPFOLDER = "$TMP"
export const LIBFOLDER = "System Library"
const createPkg = (name: string, service: AbapFsService, owner?: string) =>
  create(PACKAGE, name, PACKAGEBASEPATH, true, "", undefined, "", service, owner)

const namedFolder = (owner?: string, folder = TMPFOLDER) =>
  owner ? `${folder}_${owner.toUpperCase()}` : folder
const extractOwner = (n: string) => n.match(/\$tmp_(.*)/i)?.[1]

const toInclude = async (node: PathItem | undefined, adtPath: string, main: boolean) => {
  if (node && isAbapFolder(node?.file) && (main || node.path !== adtPath)) {
    if (node.file.object.type === PACKAGE) return node
    if (node.file.size === 0) await node.file.refresh()
    for (const i of node.file.expandPath(node.path))
      if (isAbapFile(i.file) && i.file.object.structure && i.file.object.contentsPath() === adtPath)
        return i

    for (const i of node.file.expandPath(node.path))
      if (isAbapFile(i.file) && !i.file.object.structure) {
        try {
          await node.file.object.loadStructure()
          if (i.file.object.contentsPath() === adtPath) return i
        } catch (error) {
          // ignore
        }
      }

    if (main) return node.file.mainInclude(node.path)
  }
  return node
}

const findInFolder = (
  file: FileStat,
  name: string,
  step: PathStep,
  owner?: string
): PathItem | undefined => {
  if (!isAbapFolder(file)) return
  const { "adtcore:type": steptype, "adtcore:name": stepname, "adtcore:uri": stepuri } = step

  // special handling for user specific TMP
  if (owner && file.object.type === PACKAGE && file.object.name === TMPFOLDER) {
    const objname = namedFolder(file.object.owner, file.object.name)
    if (file.object.type === steptype && objname === stepname) return { file, path: `${name}` }
  } else {
    if (file.object.type === steptype && file.object.name === stepname)
      return { file, path: `${name}` }
    return file.findAbapObject(steptype, stepname, stepuri, `${name}`)
  }
}

const findStep = async (folder: AbapFolder, path: string, step: PathStep) => {
  const hit = findInFolder(folder, path, step)
  if (hit) return hit
  await folder.refresh()
  return findInFolder(folder, path, step)
}

const INCLUDE = "PROG/I"
const lastStep = (steps: PathStep[]) => steps[steps.length - 1]
const isInclude = (step: PathStep) => step["adtcore:type"] === INCLUDE

const isTarget = (item: PathItem, target: PathStep) => {
  if (!isAbapStat(item.file)) return false
  const { type, name, path } = item.file.object
  if (path === target["adtcore:uri"]) return true
  return type === target["adtcore:type"] && name === target["adtcore:name"]
}

const includeNode = (step: PathStep): Node => ({
  OBJECT_TYPE: step["adtcore:type"],
  OBJECT_NAME: step["adtcore:name"],
  OBJECT_URI: step["adtcore:uri"],
  EXPANDABLE: "",
  TECH_NAME: step["adtcore:name"],
  OBJECT_VIT_URI: ""
})

export class Root extends Folder {
  [tag] = true
  lockManager: LockManager
  constructor(
    readonly connId: string,
    readonly service: AbapFsService
  ) {
    super()
    const tmp = createPkg(TMPPACKAGE, service)
    this.set(TMPFOLDER, new AbapFolder(tmp, this, service), true)
    const main = createPkg("", service)
    this.set(LIBFOLDER, new AbapFolder(main, this, service), true)
    this.lockManager = new LockManager(this)
  }

  private adtToFs = new Map<string, string>()

  async findByAdtUri(uri: string, main = false) {
    const baseUrl = uri.replace(/[\?#].*/, "")
    const path = this.adtToFs.get(baseUrl)
    if (path) {
      const file = this.getNode(path)
      if (file) return toInclude({ path, file }, baseUrl, main)
    }
    const node = await this.findByAdtUriInt(baseUrl)
    if (node?.path) this.adtToFs.set(baseUrl, node.path)
    return toInclude(node, baseUrl, main)
  }

  private async childNode(node: AFItem, uri: string) {
    const found = node.file.object.path
    if (found !== uri && uri.startsWith(found)) {
      if (!node.file.size) await node.file.refresh()
      for (const n of node.file.expandPath(node.path))
        if (isAbapStat(n.file) && n.file.object.path === uri) return n
    }
    return node
  }

  override async getNodeAsync(path: string) {
    const first = path.split("/").filter(x => x)?.[0]
    if (first) {
      // if belongs to the $TMP of another user, add it to the root - blacklist myself to avoid duplications
      const owner = extractOwner(first)
      // Skip if owner is the literal string "USER" (test/example data) or if it's the current user
      if (owner && owner.toUpperCase() !== "USER" && !this.isMe(owner) && !this.getNode(first)) {
        const tmp = new AbapFolder(createPkg(TMPFOLDER, this.service, owner), this, this.service)
        this.set(first, tmp, true)
        await tmp.refresh()
      }
    }
    return super.getNodeAsync(path)
  }

  private isMe(owner: string) {
    return !owner || owner.toLowerCase() === this.service.user.toLowerCase()
  }

  private baseUrl(url: string) {
    if (url.match("^/sap/bc/adt/oo/classes/.*"))
      return url.replace(/(\/source\/main)|(\/includes\/).*/, "")
    return url.replace(/\/source\/main.*$/, "")
  }

  private async getOwnerIfrelevant(steps: PathStep[], uri: string) {
    try {
      const { "adtcore:type": type, "adtcore:name": name } = steps[0]
      if (type === PACKAGE && name.match(/^\$/)) {
        // add support for other user's tmp objects - the relevant uri is the first child of $TMP, or the object itself
        const owneruri =
          (name === "$TMP" ? steps[1]?.["adtcore:uri"] : steps[0]?.["adtcore:uri"]) || uri
        const od = await this.service.objectStructure(this.baseUrl(owneruri)).catch(e => {
          const u = steps.slice(-2)[1]?.["adtcore:uri"]
          if (!u) throw e
          return this.service.objectStructure(u)
        })
        const owner = od.metaData["adtcore:responsible"]
        if (!this.isMe(owner)) return owner
      }
    } catch (error) {
      return
    }
  }

  private async findByAdtUriInt(uri: string) {
    const steps = await this.service.objectPath(uri)
    if (!steps.length) return
    const owner = await this.getOwnerIfrelevant(steps, uri)
    // add a fake $TMP if neeeded
    const { "adtcore:type": type, "adtcore:name": name } = steps[0]
    if (type === PACKAGE && name !== TMPFOLDER && name.match(/^\$/))
      steps.unshift({
        "adtcore:name": namedFolder(owner),
        "adtcore:type": PACKAGE,
        "adtcore:uri": PACKAGEBASEPATH,
        "projectexplorer:category": ""
      })
    else if (type === PACKAGE && name === TMPFOLDER && owner)
      steps[0]["adtcore:name"] = namedFolder(owner)
    const [first, ...next] = steps
    const target = lastStep(steps)!
    let node = await this.findRoot(first)
    for (const step of next) {
      if (!node || !isAbapFolder(node.file)) break
      const hit = await findStep(node.file, node.path, step)
      if (!hit && isInclude(target)) return this.attachInclude(node, target)
      node = hit
    }
    if (node && isInclude(target) && !isTarget(node, target))
      return this.attachInclude(node, target)
    // got the object, uri might be a subobject
    if (node && isAFItem(node)) node = await this.childNode(node, uri)
    return node
  }

  /** Program folders only list their main source, and the package listing can lag behind a new
   *  include, so an include SAP knows about may be missing from the tree: add it with the
   *  package's other includes, or next to its parent if the package has none */
  private attachInclude(parent: PathItem, step: PathStep) {
    const container = this.includesFolder(parent) || this.containerOf(parent)
    if (!container) return
    const object = fromNode(includeNode(step), container.object, this.service)
    const path = `${container.path}/${object.fsName}`
    const existing = container.folder.get(object.fsName)
    if (isAbapFile(existing) && existing.object.path === object.path)
      return { file: existing, path }
    if (existing) return
    const file = new AbapFile(object, container.folder, this.service)
    container.folder.set(object.fsName, file, true)
    return { file, path }
  }

  private includesFolder(item: PathItem) {
    const pkg = this.getNodePath(item.path).find(isPackageItem)
    if (!pkg) return
    const target = pkg.file.typeFolder(INCLUDE)
    if (!target) return
    const path = [pkg.path, ...target.labels].join("/")
    return { folder: target.folder, path, object: pkg.file.object }
  }

  private containerOf(item: PathItem) {
    const object = isAbapStat(item.file) ? item.file.object : undefined
    if (isFolder(item.file)) return { folder: item.file, path: item.path, object }
    const path = item.path.replace(/\/[^/]*$/, "")
    const folder = this.getNode(path)
    if (isFolder(folder)) return { folder, path, object }
  }

  private async findRoot(step: PathStep) {
    for (const { file, name } of this) {
      const hit = findInFolder(file, `/${name}`, step)
      if (hit) return hit
    }
    const owner = extractOwner(step["adtcore:name"])
    if (owner) {
      const tmp = createPkg(TMPFOLDER, this.service, owner)
      this.set(step["adtcore:name"], new AbapFolder(tmp, this, this.service), true)
    }
    for (const { file, name } of this) {
      if (!isAbapFolder(file)) continue
      await file.refresh()
      const hit = findInFolder(file, `/${name}`, step, owner)
      if (hit) return hit
    }
  }
}

export function createRoot(connId: string, service: AbapFsService) {
  return new Root(connId, service)
}

export const isRoot = (x: any): x is Root => !!x?.[tag]
