# 物理系统 · 积木

86 个 opcode，77 个入口，扩展 id `gandiPhysics`。用户文档是 `packages/editor/docs/features/physics.md`；这里列 opcode、
参数名和旧积木的去向，给写演示作品生成器、代码模式、智能体指南的人查。

opcode、参数名（`arguments` 的键和键序）、菜单的键、存档键上线后不能改，只能加。

## 规矩

- **默认操作自己**。标记了 `targetable: true` 的积木可展开末尾的 `AS1`，在舞台或角色上指定原件、ID、多莉标签或范围选择。命令对每个命中的实例执行，布尔值取任一，数值及文本要求唯一目标。碰撞事件仍在实际触发者上执行。
- **设置在装配里配**（类型、质量、材质、碰撞层、手感……），积木只管运行起来以后的事。世界的设置在
  舞台的「物理世界」一节；视角在场景公共节 `scene.world.view`，物理不存。
- **积木不写进作品**：建的、改的、删的都只管这一次运行，没在运行时单击积木也一样。
  「我」的设置（`setKind` `setMine` `changeMine` `setFlag` `setFeel`）停止时清掉；积木建的关节、力场、
  液体、软体、绳和 `setWorld` 改的值留到下一次绿旗。新加的积木建了东西要过控制器的 `markRuntime`。
- **按名字找**：关节、液体、软体、绳、力场。先找「我」身上的，没有再找全场的；同名的一起响应，读数
  读第一个；找不到不算错，读数是空的。**同名再建是换掉或挪动原来那个**，不会越建越多。
- **要等的积木返回 Promise**：`warmUp` 算完才往下走；`setKind` 等身体建好（头一回要描造型轮廓），
  `setVel` `changeVel` `push` `setSpin` `teleportTo` `slide` `startForce` `connect` 遇到身体还在建也等。
- **参数缺了就不做事**（旧作品里上一版的同名积木）：命令不动任何东西，读数是空的，帽子不触发，不抛错。
- 特殊菜单值：`_any_`（任意物体 / 任意液体）、`_myself_`（我）、`_world_`（世界）。
- `isTouching`、`whenHit` 的 `OTHER` 支持角色名及其克隆、ID 或多莉标签，`connect` 的另一端要求唯一目标。共用 VM 的 `name:`、`id:`、`tag:` 解析规则。

## 积木

「我」一栏打勾的是需要角色上下文的积木。VM 自动给标有 `targetable` 的积木增加「作用对象」并开放舞台使用。以下表格省略可选的 `AS1`。

默认展开「基础」的 10 个入口。方向冲刺、坐标冲刺和定时控速共用一个下拉。速度增量和按质量施加冲量仍是两种独立操作。下表按原始 opcode 分列，切换操作不改变调用签名。事件帽子可点「＋」逐个显示参数，拖出后读取该次事件的值。

- `whenHit` 的参数顺序为 `ID`、`NAME`、`X`、`Y`、`NX`、`NY`。拖出对方的角色或克隆体 ID、名称、接触点 X 和 Y、法线 NX 和 NY。无接触点时坐标与法线为空。
- `whenImpact` 的参数顺序为 `ID`、`IMPULSE`、`X`、`Y`、`NX`、`NY`。拖出对方 ID、冲量、撞击点 X 和 Y、法线 NX 和 NY。
- `whenJointBreak` 的参数顺序为 `FORCE`、`TORQUE`。拖出断裂时的力和扭矩。
- `whenLiquid` 的参数顺序为 `WATER`、`RATIO`、`PREV`。拖出水体名称、当前与上次的浸没比例。
- `whenSoftTear` 的参数顺序为 `EDGES`、`NODES`。拖出断开的边数与新增节点数。

### 基础

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `setKind(KIND)` | 把我的物理设为 [KIND] | ✓ | `kinds`：`dynamic` `static` `kinematic` `character` `on` `off`。`on` = 打开，类型回到装配里选的那种 |
| `setVel(X, Y)` | 把速度设为 x [X] y [Y] | ✓ | 舞台单位/秒 |
| `changeVel(X, Y)` | 把速度增加 x [X] y [Y] | ✓ | |
| `push(X, Y)` | 推我一下 x [X] y [Y] | ✓ | 一次冲量 |
| `isOnGround()` | 站在地面上？ | ✓ | 「角色」类型问角色系统，其余问刚体接触 |
| `isTouching(OTHER)` | 碰到 [OTHER]？ | ✓ | `who`：`_any_` 或角色名 |
| `whenHit(EVENT, OTHER)` | 当我 [EVENT] [OTHER] | ✓ | 帽子。`hitEvents`：`touch` `leave` `stomp` `stomped` `head` `headed` `side` `sided` `interacted` |
| `hitValue(PROP)` | 碰到的 [PROP] | | 帽子脚本里读。`hitValues`：`other` `x` `y` `nx` `ny` `impulse` `shape` `otherShape` `targetId` |
| `myValue(PROP)` | 我的 [PROP] | ✓ | `myValues`：`vx` `vy` `speed` `spin` `mass` `friction` `restitution` `gravityScale` `kind`。`kind` 读到的是键：`dynamic` `static` `kinematic` `character` `off` |
| `driveVelocity(MODE, X, Y, SECONDS)` | [MODE] 速度 x [X] y [Y] 持续 [SECONDS] 秒 | ✓ | `straight` 控制双轴，`horizontal` 或 `vertical` 控制单轴。0 秒取消，结束保留惯性。用 `myValue("driveRemaining")` 查看剩余秒数 |
| `moveWithInput(MODE, SPEED)` | 按输入 [MODE] 速度 [SPEED] | ✓ | 放入循环，每帧读取输入。平台走跳用 `platformer`，俯视用 `topdown`，左右行走用 `walk` |
| `dash(AIM, SPEED, SECONDS)` | 朝 [AIM] 冲刺 速度 [SPEED] 持续 [SECONDS] 秒 | ✓ | 按一次触发。读取指定方向、鼠标或当前输入，无方向时用面向 |
| `dashXY(MODE, X, Y, SPEED, SECONDS)` | [MODE] x [X] y [Y] 冲刺 速度 [SPEED] 时间 [SECONDS] 秒 | ✓ | `point` 朝向坐标，`through` 自动延长时间直到能通过目标，`vector` 只取向量方向。墙仍能挡住冲刺 |

### 身体参数

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `setMine(PROP, VALUE)` | 把我的 [PROP] 设为 [VALUE] | ✓ | `props`：`friction` `restitution` `mass` `linearDamping` `gravityScale` `layer` `footprint` |
| `changeMine(PROP, VALUE)` | 把我的 [PROP] 增加 [VALUE] | ✓ | 同上 |
| `setFlag(FLAG, ONOFF)` | 把我的 [FLAG] 设为 [ONOFF] | ✓ | `flags`：`oneWay` `fixedRotation` `sensor` `bullet` `depthSort`；`onOffs`：`on` `off` |

### 碰撞进阶

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `otherValue(PROP)` | 碰到的角色的 [PROP] | | `otherProps`（收积木）：`x` `y` `direction` `costume` `name`；别的字当对方的变量名读 |
| `whenImpact(VALUE)` | 当我被撞的力度超过 [VALUE] | ✓ | 帽子 |
| `setContactMode(OTHER, MODE)` | 与 [OTHER] [MODE] | ✓ | `dash` 只在直线冲刺时穿过，`pass` 只检测不阻挡，`normal` 恢复原碰撞规则 |
| `setCollidesWith(LAYERS)` | 把我撞的碰撞层设为 [LAYERS] | ✓ | `全部`/`all`，或层号如 `1,3`；`无`/`none` 什么都不撞 |
| `setLayerCollision(LAYER, ONOFF)` | 把我与碰撞层 [LAYER] 的碰撞设为 [ONOFF] | ✓ | 开或关我和某一层（1–16）的碰撞 |
| `collidesWithValue()` | 我撞的碰撞层 | ✓ | `all`、`none`，或层号如 `1,3` |

### 施力与位移

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `blast(TARGET, X, Y, RADIUS, POWER)` | 把 [TARGET] 从 x [X] y [Y] 向外推 半径 [RADIUS] 力度 [POWER] | | 只作用于已启用的动态刚体。按中心距离线性衰减，负值向内吸 |
| `setSpin(VALUE)` | 把转速设为 [VALUE] | ✓ | 度/秒 |
| `teleportTo(X, Y)` | 传送到 x [X] y [Y] | ✓ | 速度保留 |
| `slide(DX, DY)` | 移动 x [DX] y [DY]，碰到东西沿表面滑 | ✓ | |
| `startForce(NAME, X, Y)` | 一直推我 [NAME] x [X] y [Y] | ✓ | 有名字的持续力 |
| `stopForce(NAME)` | 停止推我 [NAME] | ✓ | |

### 角色控制

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `platformer(DIR, JUMP)` | 按平台角色走：左右 [DIR] 跳 [JUMP] | ✓ | 每帧执行。动态物体也能用 |
| `topdown(X, Y)` | 按俯视角走 x [X] y [Y] | ✓ | 每帧执行。只管「角色」类型 |
| `climb(Y)` | 按爬梯走：上下 [Y] | ✓ | 控制沿梯子上下移动 |
| `walkPatrol(SPEED, LEDGE)` | 巡逻：速度 [SPEED]，到边缘 [LEDGE] | ✓ | `ledgeModes`：`fall` `turn` |
| `setFacing(FACE)` | 让我 [FACE] | ✓ | `faceModes`：`turn` `left` `right` |
| `charValue(PROP)` | 角色的 [PROP] | ✓ | `charValues`：`wall` `ceiling` `inWater` `facing` `face4` `faceX` `faceY` `moving`。`face4` 读到方向：0 上、90 右、180 下、-90 左 |
| `setFeel(PROP, VALUE)` | 把手感的 [PROP] 设为 [VALUE] | ✓ | `feels`：`maxSpeed` `acceleration` `deceleration` `jumpHeight` `fallGravity` `maxFallSpeed` `stepHeight` `bounce` |

### 前方交互

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `interactFront(DISTANCE)` | 和面前 [DISTANCE] 以内的东西交互 | ✓ | 对方收到 `whenHit` 的 `interacted` |
| `objectAhead(DISTANCE)` | 面前 [DISTANCE] 以内的物体 | ✓ | 读角色名 |

### 高度与坡道

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `setSurface(TYPE, FROM, TO, THICKNESS)` | 用我的轮廓做 [TYPE] 起高 [FROM] 终高 [TO] 厚 [THICKNESS] | ✓ | 定义地面、斜坡和桥面的高度及厚度 |
| `setElevation(Z, HEIGHT)` | 设我的脚底高度 [Z] 身高 [HEIGHT]（0 关） | ✓ | 设置立体碰撞范围，身高填 0 关闭 |
| `changeElevation(PROP, VALUE)` | 设我的 [PROP] 为 [VALUE] | ✓ | 设置高度或起跳速度 |
| `elevationValue(PROP)` | 我的高度信息 [PROP] | ✓ | 查询支撑面、脚底高度等 |
| `walkElevation(X, Y, Z)` | 沿地面走向 x [X] y [Y] 高度 [Z] | ✓ | 目标为指定高度上的一点 |

### 空间查询

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `inRadius(TARGET, X, Y, RADIUS)` | 从 [TARGET] 选出 x [X] y [Y] 半径 [RADIUS] 内的角色 | | `actors` 菜单默认 `_all_`，含所有本场景角色及克隆。按中心距离筛选，包含圆周。返回可传给 `AS1` 的运行时选择快照 |
| `rayValue(X1, Y1, X2, Y2, PROP)` | 从 x [X1] y [Y1] 到 x [X2] y [Y2] 的射线碰到的 [PROP] | | `rayValues`：`object` `x` `y` `distance` `nx` `ny` `targetId`。同一步里同一条射线只算一次 |
| `sweepValue(DX, DY, PROP)` | 我往 x [DX] y [DY] 走会碰到的 [PROP] | ✓ | 同用 `rayValues`。没有角色时 ID 为空串 |
| `objectsIn(TYPE, X, Y, WIDTH, HEIGHT)` | [TYPE] x [X] y [Y] 宽 [WIDTH] 高 [HEIGHT] 里的物体 | | `regionTypes`：`rectangle` `circle`。x、y 是中心；圆的直径是 `WIDTH`。读到名字表（JSON 数组） |
| `touchers()` | 碰着我的物体 | ✓ | 名字表 |

### 关节

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `connect(OTHER, TYPE, NAME)` | 把我和 [OTHER] 用 [TYPE] 连起来 叫 [NAME] | ✓ | `jointOthers`：`_world_` 或角色名。`jointTypes`：`distance` `spring` `rope` `revolute` `prismatic` `weld` `wheel` `motor` `friction` `mouse` |
| `setJoint(NAME, PROP, VALUE)` | 把关节 [NAME] 的 [PROP] 设为 [VALUE] | | `jointProps`：`length` `frequency` `damping` `motorSpeed` `maxMotorForce` `lower` `upper` `breakForce` |
| `jointValue(NAME, PROP)` | 关节 [NAME] 的 [PROP] | | |
| `removeJoint(NAME)` | 断开关节 [NAME] | | |
| `whenJointBreak(NAME)` | 当关节 [NAME] 断裂 | | 帽子 |

### 粒子液体

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `fillLiquid(TYPE, X, Y, WIDTH, HEIGHT, NAME)` | 在 [TYPE] x [X] y [Y] 宽 [WIDTH] 高 [HEIGHT] 里灌满 [NAME] | | 没有这种液体就新建。同一块区域再灌先清再灌 |
| `injectLiquid(NAME, COUNT, X, Y, VX, VY)` | 往 [NAME] 注入滴数 [COUNT] 位置 x [X] y [Y] 初速度 x [VX] y [VY] | | 没有就新建 |

### 水体外观

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `setLiquid(NAME, PROP, VALUE)` | 把 [NAME] 的 [PROP] 设为 [VALUE] | | `liquidProps`：`viscosity` `damping` `density` `surfaceTension` `spacing` `gravityScale` `color` `opacity`（0–100） |
| `setLiquidTexture(NAME, SLOT, COSTUME)` | 把 [NAME] 的 [SLOT] 纹理设为造型 [COSTUME] | ✓ | 按纹理槽选择造型 |
| `setWaterShader(NAME, CODE)` | 把 [NAME] 的着色器设为 [CODE] | | 应用水面着色器 |
| `setWaterParam(NAME, INDEX, VALUE)` | 把 [NAME] 的着色器参数 [INDEX] 设为 [VALUE] | | 按索引设置水面着色器参数 |

### 水面与流动

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `makeWater(NAME, WIDTH, HEIGHT)` | 把我变成水面 [NAME] 宽 [WIDTH] 高 [HEIGHT] | ✓ | 带波动的表面 |
| `splashWater(NAME, X, POWER)` | 在 [NAME] 的 x [X] 溅起水花，力度 [POWER] | | 扰动指定横坐标处的水面 |
| `waterLevel(NAME, X)` | [NAME] 在 x [X] 的水面高度 | | 读取局部水面高度 |
| `makeFlowWater(NAME, WIDTH, HEIGHT, CELL)` | 把我变成流动的水 [NAME] 宽 [WIDTH] 高 [HEIGHT] 格子 [CELL] | ✓ | 按格子模拟流动，格子越小，模拟成本越高 |
| `pourWater(NAME, X, Y, AMOUNT, RADIUS)` | 往 [NAME] 的 x [X] y [Y] 倒水 [AMOUNT] 半径 [RADIUS] | | 向流动网格添加水量 |

### 水体交互

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `liquidValue(NAME, PROP)` | [NAME] 的 [PROP] | | `liquidValues`：上面八项加 `count` |
| `liquidAction(ACTION, NAME)` | [ACTION] [NAME] | | `liquidActions`：`clear` `delete` |
| `isInLiquid(X, Y, NAME)` | x [X] y [Y] 在 [NAME] 里？ | | |
| `immersion(NAME)` | 我泡在 [NAME] 里的比例 | ✓ | 0–1 |
| `whenLiquid(EVENT, NAME)` | 当我 [EVENT] [NAME] | ✓ | 帽子。`liquidPhases`：`enter` `leave`；`liquidAny`：`_any_` 或液体名 |

### 软体与绳

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `enableSoft(KIND, SPACING)` | 把我变成 [KIND]，网格间距 [SPACING] | ✓ | `softKinds`：`soft` `cloth` |
| `placeRope(NAME, X1, Y1, X2, Y2, SEGMENTS)` | 拉一根绳 [NAME]，从 x [X1] y [Y1] 到 x [X2] y [Y2]，分 [SEGMENTS] 段 | | |
| `placeBridge(NAME, X1, Y1, X2, Y2, SAG)` | 搭一座吊桥 [NAME]，从 x [X1] y [Y1] 到 x [X2] y [Y2]，下垂 [SAG] | | 固定 20 段，两端钉住 |
| `softAction(NAME, ACTION)` | 让 [NAME] [ACTION] | | `softNames`：`_myself_` 或绳的名字。`softActions`：`reset` `remove` `delete`（`remove` 变回普通角色，只对变软的角色起作用；绳、吊桥用 `delete`） |
| `softValue(NAME, PROP)` | [NAME] 的 [PROP] | | `softValues`：上面八项加 `nodes` |

### 软体外观

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `setSoft(NAME, PROP, VALUE)` | 把 [NAME] 的 [PROP] 设为 [VALUE] | | `softProps`：`damping` `shapeStiffness` `stretchCompliance` `bendCompliance` `mass` `friction` `tearThreshold` `width`（`width` 只对绳、吊桥） |
| `setSoftColor(NAME, COLOR)` | 把 [NAME] 的颜色设为 [COLOR] | | 只对绳、吊桥。默认指着「绳1」 |
| `setRopeTexture(NAME, COSTUME, MODE)` | 把 [NAME] 的纹理设为造型 [COSTUME] [MODE] | ✓ | 可选择纹理的铺设方式 |

### 软体节点

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `pinNodes(NAME, TYPE, X, Y, WIDTH, HEIGHT, ACTION)` | 把 [NAME] 在 [TYPE] x [X] y [Y] 宽 [WIDTH] 高 [HEIGHT] 里的节点 [ACTION] | | `pins`：`pinWorld` `pinMe` `unpin` |
| `nodeValue(NAME, NODE, PROP)` | [NAME] 第 [NODE] 个节点的 [PROP] | | `nodeValues`：`x` `y` `vx` `vy` `mass` `radius` `fixed` |
| `whenSoftTear(NAME)` | 当 [NAME] 撕裂 | | 帽子 |

### 力场

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `placeField(X, Y, RADIUS, KIND, NAME)` | 在 x [X] y [Y] 半径 [RADIUS] 放一个 [KIND] 力场 叫 [NAME] | | `fieldKinds`：`force`（风）`attract` `repel` `vortex` `damping` |
| `setField(NAME, PROP, VALUE)` | 把力场 [NAME] 的 [PROP] 设为 [VALUE] | | `fieldProps`：`strength` `x` `y` `radius` `direction` `falloff` |
| `objectsInField(NAME)` | 力场 [NAME] 里的物体 | | 名字表 |
| `removeField(NAME)` | 删除力场 [NAME] | | |

### 物理世界

| opcode（参数） | 积木 | 我 | 说明 |
|:--|:--|:-:|:--|
| `worldAction(ACTION)` | [ACTION] 物理 | | `worldDos`：`pause` `resume` `step` `reset` `record` |
| `setWorld(PROP, VALUE)` | 把世界的 [PROP] 设为 [VALUE] | | `worldProps`：`gravityY` `gravityX` `timeScale` `groundFriction` |
| `worldValue(PROP)` | 世界的 [PROP] | | `worldValues`：`bodies` `joints` `time` `paused` `gravityY` `gravityX` `timeScale` |
| `warmUp(SECONDS)` | 先空跑 [SECONDS] 秒 | | 0–20 秒，算完才往下走 |
| `snapshot()` | 世界存档 | | 一串 JSON，`format: 'gandi.physics.checkpoint'` |
| `restore(DATA)` | 读取世界存档 [DATA] | | |

能塞积木的菜单有 `who` `actors` `aims` `jointOthers` `jointNames` `liquidNames` `shaderFiles` `myCostumes` `liquidAny` `softNames` `fieldNames`
`otherProps`。它们在存档里是影子积木 `gandiPhysics_menu_<菜单名>`，字段名同菜单名；别的菜单是字段，
字段名就是参数名。写代码时用键；`kinds` `props` `flags` `feels` `otherProps` `worldProps` `worldValues`
七张填中文名、英文名也认。

## 没有积木的

- 类型、质量模式、角色的模式、其余的手感参数、隐藏时：装配「物理」一节。碰撞层「撞哪些」也能用 `setCollidesWith` / `setLayerCollision` 在运行中改。
- 视角、边界、画面插值、时钟、鼠标拖拽：舞台的场景设置。
- 粒子接物理：粒子效果的层里开「物理」，粒子包调物理的 `attach(发射器 id, spec)`。物理不出积木、不存档。
- 物理性能、最近的错误：调试面板「引擎」页。

## 旧积木的去向

线上（2026-09-23 起）那一版一共 83 块，带一个「对象」参数。它们的定义已经全部删掉：旧作品里 opcode
现在没有了的是占位块；opcode 和现在一样、参数名不一样的 20 块按现在的样子画、缺着参数，执行时不做事。

### opcode 换了的

| 旧 | 新 | 说明 |
|:--|:--|:--|
| `bodyOn(ONOFF)` | `setKind` | 「关」= `off`；「开」要写成具体的类型，或者在装配里选好 |
| `setBody(OBJECT, PROPERTY, VALUE)` | `setMine` / `setFlag` / `setKind` | 用末尾的 `AS1` 指定对象。属性是类型用 `setKind`，是开关用 `setFlag`。不常用的属性在装配里 |
| `changeBody(OBJECT, PROPERTY, VALUE)` | `changeMine` | 用末尾的 `AS1` 指定对象 |
| `bodyValue(OBJECT, PROPERTY)` | `myValue` | 只读「我」的 |
| `bodyExists(OBJECT)` | — | 没有对应的积木（`myValue` 的 `kind` 读到 `off` 就是没开） |
| `touching(OBJECT, OTHER)` | `isTouching` | 只问「我」 |
| `onGround(OBJECT)` | `isOnGround` | |
| `contactObjects(OBJECT)` | `touchers` | |
| `setVelocity(OBJECT, X, Y)` | `setVel` | |
| `addVelocity(OBJECT, X, Y)` | `changeVel` | |
| `setAngular(OBJECT, VALUE)` | `setSpin` | |
| `apply(OBJECT, KIND, X, Y)` | `push` / `startForce` | 冲量 = `push`；力 = `startForce`（一直推，用 `stopForce` 停） |
| `applyTorque(OBJECT, VALUE)` | — | 没有对应的积木 |
| `setForce(OBJECT, NAME, X, Y)` | `startForce` | |
| `removeForce(OBJECT, NAME)` | `stopForce` | |
| `teleport(OBJECT, X, Y, MODE)` | `teleportTo` | 速度总是保留；要清掉后面接 `setVel(0, 0)` |
| `moveAndSlide(OBJECT, X, Y)` | `slide` | 参数 `X` `Y` → `DX` `DY` |
| `platformerMove(OBJECT, DIR, JUMP)` | `platformer` | |
| `characterMode(OBJECT, MODE)` | — | 没有积木：装配「物理」一节的「模式」 |
| `platformerSet(OBJECT, PARAM, VALUE)` | `setFeel` | 常用八项；其余在装配里。参数 `PARAM` → `PROP` |
| `topdownMove(OBJECT, X, Y)` | `topdown` | |
| `patrol(OBJECT, SPEED, LEDGE)` | `walkPatrol` | |
| `characterFace(OBJECT, FACE)` | `setFacing` | |
| `characterValue(OBJECT, PROPERTY)` | `charValue` / `isOnGround` / `myValue` | 「在地面上」用 `isOnGround`，x / y 速度用 `myValue`，其余 `charValue` |
| `interact(OBJECT, DISTANCE)` | `interactFront` | |
| `facingObject(OBJECT, DISTANCE)` | `objectAhead` | |
| `depthSortMe(ONOFF, OFFSET)` | `setFlag` | `FLAG` 选 `depthSort`；偏移在装配里 |
| `whenContact(PHASE, OTHER)` | `whenHit` | 开始 = `touch`，结束 = `leave`；「任意」写 `_any_` |
| `whenCharacter(EVENT, OTHER)` | `whenHit` | `stomp` `stomped` `head` `headed` `side` `sided` `touch` `interacted` 这几个键没变；旧的 `interact`（交互了）没有了 |
| `characterOther()` | `hitValue` | `PROP` 选 `other` |
| `characterOtherValue(PROPERTY)` | `otherValue` | 参数 `PROPERTY` → `PROP` |
| `contactValue(PROPERTY)` | `hitValue` | 键没变，少了 `sensor` |
| `whenPointContact(PHASE, GROUP)` | — | 没有对应的积木（碰到液体用 `whenLiquid`） |
| `raycast(WORLD, X1, Y1, X2, Y2, NAME)` | `rayValue` | 不用先「记为」一个名字：`rayValue` 直接带两个端点 |
| `queryRegion(WORLD, TYPE, X, Y, W, H)` | `objectsIn` | `W` `H` → `WIDTH` `HEIGHT`，没有 `WORLD` |
| `createJoint(OBJECT, OTHER, TYPE, NAME)` | `connect` | 一头总是「我」 |
| `changeJoint(JOINT, PROPERTY, VALUE)` | — | 没有对应的积木（读出来加了再设） |
| `createLiquid(NAME)` | — | 不用了：`fillLiquid` / `injectLiquid` 按名字找，没有就新建 |
| `liquidContains(X, Y, LIQUID)` | `isInLiquid` | `LIQUID` → `NAME` |
| `liquidImmersion(OBJECT, LIQUID)` | `immersion` | 只读「我」的 |
| `softNodes(SOFT, TYPE, X, Y, W, H, ACTION, AX, AY)` | `pinNodes` | 只剩 `pinWorld` `pinMe` `unpin`；`impulse` `move` 两种和 `AX` `AY` 没有了 |
| `softNodeValue(SOFT, NODE, PROPERTY)` | `nodeValue` | |
| `createRope(NAME, X1, Y1, X2, Y2, SEGMENTS)` | `placeRope` | 参数没变 |
| `createBridge(NAME, X1, Y1, X2, Y2, SAG, SEGMENTS)` | `placeBridge` | 没有 `SEGMENTS`（固定 20 段） |
| `setRope(SOFT, PROPERTY, VALUE)` | `setSoft` / `setSoftColor` | 绳和软体共用。旧的 `appearance.width` 是 `setSoft` 的 `width`，`appearance.color` 用 `setSoftColor`；贴图、透明度、端点形状没有了 |
| `ropeValue(SOFT, PROPERTY)` | `softValue` | 宽度读 `width` |
| `removeRope(SOFT)` | `softAction` | `ACTION` 选 `delete` |
| `createField(NAME, KIND, X, Y, R)` | `placeField` | `R` → `RADIUS`，参数先后变成 `(X, Y, RADIUS, KIND, NAME)` |
| `fieldValue(FIELD, PROPERTY)` | — | 没有对应的积木 |
| `fieldObjects(FIELD)` | `objectsInField` | |
| `coupleEmitter(EMITTER, MODE)` `coupleLiquid(EMITTER, LIQUID)` `uncouple(EMITTER)` `setParticle(EMITTER, PROPERTY, VALUE)` | — | 没有了：粒子效果的层里开「物理」 |
| `world(WORLD, ACTION)` | `worldAction` | 只管默认世界；`pause` `resume` `step` `reset` `record` 没变，旧的 `run` 没有了 |
| `prewarm(WORLD, SECONDS)` | `warmUp` | |
| `checkpoint(WORLD)` | `snapshot` | |
| `configJSON()` `loadConfig(JSON)` | — | 没有对应的积木 |
| `performance(PROPERTY)` `lastErrorText()` | — | 没有对应的积木（调试面板「引擎」页） |

### opcode 没变、参数变了的

| 旧 | 新 | 说明 |
|:--|:--|:--|
| `rayValue(NAME, PROPERTY)` | `rayValue(X1, Y1, X2, Y2, PROP)` | **意思不一样**：旧的读记下的那条射线，新的现发一条 |
| `setJoint(JOINT, PROPERTY, VALUE)` | `setJoint(NAME, PROP, VALUE)` | |
| `jointValue(JOINT, PROPERTY)` | `jointValue(NAME, PROP)` | |
| `removeJoint(JOINT)` | `removeJoint(NAME)` | |
| `whenJointBreak(JOINT)` | `whenJointBreak(NAME)` | |
| `fillLiquid(LIQUID, TYPE, X, Y, W, H, SPACING)` | `fillLiquid(TYPE, X, Y, WIDTH, HEIGHT, NAME)` | 名字挪到最后；没有 `SPACING`（用 `setLiquid` 的 `spacing`） |
| `injectLiquid(LIQUID, COUNT, X, Y, VX, VY)` | `injectLiquid(NAME, COUNT, X, Y, VX, VY)` | |
| `setLiquid(LIQUID, PROPERTY, VALUE)` | `setLiquid(NAME, PROP, VALUE)` | `alpha`（0–1）改成 `opacity`（0–100） |
| `liquidValue(LIQUID, PROPERTY)` | `liquidValue(NAME, PROP)` | |
| `liquidAction(LIQUID, ACTION)` | `liquidAction(ACTION, NAME)` | 先后变了 |
| `whenLiquid(PHASE, LIQUID)` | `whenLiquid(EVENT, NAME)` | |
| `setSoft(SOFT, PROPERTY, VALUE)` | `setSoft(NAME, PROP, VALUE)` | |
| `softValue(SOFT, PROPERTY)` | `softValue(NAME, PROP)` | |
| `softAction(SOFT, ACTION)` | `softAction(NAME, ACTION)` | |
| `whenSoftTear(SOFT)` | `whenSoftTear(NAME)` | |
| `setField(FIELD, PROPERTY, VALUE)` | `setField(NAME, PROP, VALUE)` | |
| `removeField(FIELD)` | `removeField(NAME)` | |
| `setWorld(WORLD, PROPERTY, VALUE)` | `setWorld(PROP, VALUE)` | 没有 `WORLD` |
| `worldValue(WORLD, PROPERTY)` | `worldValue(PROP)` | 没有 `WORLD` |
| `restore(JSON)` | `restore(DATA)` | |

参数完全没变、旧作品里照常起作用的只有两块：`enableSoft(KIND, SPACING)` 和 `whenImpact(VALUE)`。

旧积木的属性下拉比现在长得多（那一版把所有属性都摆出来选）。现在的菜单里没有的键，要去装配里设，
或者就是没有了；现在每张菜单的键写在上面各表的「说明」里。

### 菜单的特殊值

| 菜单 | 旧 | 新 |
|:--|:--|:--|
| `who`、`liquidAny` | `any` | `_any_` |
| `softNames` | `self` | `_myself_` |
| `jointOthers` | `@world` | `_world_` |
| `otherProps` | `方向` `造型` `名字` | `direction` `costume` `name` |

## 存档键

| 哪一份 | 现在 |
|:--|:--|
| 作品配置 `gandi.configs.gandiPhysics` | 只存和默认不一样的，新作品是 `{"v":2}`。旧的 `version` `enabled` `particleBindings` `worlds[].view` 读的时候转一次 |
| 装配「物理」一节 `data.physics` | 每一层（物体 / 文件夹 / 单张造型）头一回写带 `v: 2`。`whenHidden`：`keep` `off` `noCollision`（旧键 `hiddenMode` 还读） |
| 场景公共节 `scene.world` | `{v: 1, view}`，`view` 是 `side` `topdown` `oblique`。光照、物理、粒子、地图共用 |
| 场景 `scene.physicsWorld` | 头一回写带 `v: 1`；里面不再写 `view` |
| 碰撞体 `items.hull[]` | 碰撞页新建的每一件带 `v: 1` |
| 角色 `extensionStorage.gandiPhysics` | 不再写；旧作品里存着的照读 |
| 世界存档串 | 版本字段是 `v`（旧的 `version` 也读） |
