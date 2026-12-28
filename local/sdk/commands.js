'use strict';

const { LocalDatabaseError, expose } = require('./errors');
const { isPlainObject } = require('./values');

const QUERY_OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'nin', 'exists']);
const UPDATE_OPS = new Set(['set', 'remove', 'inc', 'mul', 'push', 'pull', 'addToSet']);
const COMPARE_OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte']);
const ACCUMULATORS = new Set(['sum', 'first', 'last', 'avg', 'min', 'max', 'push', 'addToSet']);

class FieldCommand {
  constructor(op, operand, parts) {
    this.op = op;
    this.operand = operand;
    this.parts = parts || null;
  }

  and(other) {
    if (!(other instanceof FieldCommand)) {
      throw new LocalDatabaseError('字段条件的 and 需要另一个字段条件');
    }
    if (this.op === 'chain' || other.op === 'chain' || QUERY_OPS.has(this.op)) {
      const left = this.op === 'chain' ? this.parts : [this];
      const right = other.op === 'chain' ? other.parts : [other];
      if (left.some((part) => !QUERY_OPS.has(part.op)) || right.some((part) => !QUERY_OPS.has(part.op))) {
        throw new LocalDatabaseError('更新指令不能用 and 组合');
      }
      return new FieldCommand('chain', null, left.concat(right));
    }
    throw new LocalDatabaseError('这个指令不能用 and 组合');
  }
}

class LogicCommand {
  constructor(op, items) {
    this.op = op;
    this.items = items;
  }
}

class ServerDate {
  constructor(offset) {
    this.offset = offset;
  }
}

class CloudRegExp {
  constructor(options) {
    if (!options || typeof options.regexp !== 'string') {
      throw new LocalDatabaseError('db.RegExp 需要 regexp 字符串');
    }
    if (options.regexp.length === 0 || options.regexp.length > 256) {
      throw new LocalDatabaseError('正则长度无效，已拒绝执行');
    }
    const flags = options.options == null ? '' : String(options.options);
    if (!/^[imsuy]*$/.test(flags)) throw new LocalDatabaseError('正则选项无效');
    try {
      this.regexp = new RegExp(options.regexp, flags);
    } catch (error) {
      throw new LocalDatabaseError('正则无法编译，已拒绝执行');
    }
    this.source = options.regexp;
    this.flags = flags;
  }
}

class AggOp {
  constructor(op, args) {
    this.op = op;
    this.args = args;
  }
}

function isFieldCommand(value) {
  return value instanceof FieldCommand;
}

function isLogicCommand(value) {
  return value instanceof LogicCommand;
}

function isServerDate(value) {
  return value instanceof ServerDate;
}

function isCloudRegExp(value) {
  return value instanceof CloudRegExp;
}

function isAggOp(value) {
  return value instanceof AggOp;
}

function isQueryStyleAgg(value) {
  return isAggOp(value)
    && (COMPARE_OPS.has(value.op) || value.op === 'exists')
    && value.args.length === 1
    && !Array.isArray(value.args[0]);
}

function validateQueryOperand(op, operand) {
  if (op === 'exists') {
    if (operand !== true && operand !== false) throw new LocalDatabaseError('exists 只接受 true 或 false');
    return;
  }
  if (op === 'in' || op === 'nin') {
    if (!Array.isArray(operand)) throw new LocalDatabaseError(`${op} 需要数组，已拒绝执行`);
    return;
  }
  if (operand === undefined) throw new LocalDatabaseError(`${op} 不能使用 undefined`);
}

function serverDate(options) {
  let offset = 0;
  if (options != null) {
    if (!isPlainObject(options) || !Object.prototype.hasOwnProperty.call(options, 'offset')) {
      throw new LocalDatabaseError('serverDate 只接受 { offset }');
    }
    offset = options.offset;
    if (typeof offset !== 'number' || !Number.isFinite(offset)) {
      throw new LocalDatabaseError('serverDate.offset 必须是有限数字');
    }
  }
  return new ServerDate(offset);
}

function createCommands() {
  const command = {};
  for (const op of QUERY_OPS) {
    command[op] = (operand) => {
      validateQueryOperand(op, operand);
      return new FieldCommand(op, operand);
    };
  }
  command.set = (operand) => {
    if (operand === undefined) throw new LocalDatabaseError('set 不能使用 undefined');
    return new FieldCommand('set', operand);
  };
  command.remove = function remove() {
    if (arguments.length !== 0) throw new LocalDatabaseError('remove 不接受参数');
    return new FieldCommand('remove', null);
  };
  command.inc = (operand) => {
    if (typeof operand !== 'number' || !Number.isFinite(operand)) {
      throw new LocalDatabaseError('inc 需要有限数字');
    }
    return new FieldCommand('inc', operand);
  };
  command.mul = (operand) => {
    if (typeof operand !== 'number' || !Number.isFinite(operand)) {
      throw new LocalDatabaseError('mul 需要有限数字');
    }
    return new FieldCommand('mul', operand);
  };
  for (const op of ['push', 'pull', 'addToSet']) {
    command[op] = (operand) => {
      if (operand === undefined) throw new LocalDatabaseError(`${op} 不能使用 undefined`);
      return new FieldCommand(op, operand);
    };
  }
  command.and = (items) => {
    if (!Array.isArray(items) || items.length === 0) {
      throw new LocalDatabaseError('and 需要非空条件数组');
    }
    return new LogicCommand('and', items.slice());
  };
  command.or = (items) => {
    if (!Array.isArray(items) || items.length === 0) {
      throw new LocalDatabaseError('or 需要非空条件数组');
    }
    return new LogicCommand('or', items.slice());
  };

  const aggregate = {};
  for (const op of COMPARE_OPS) {
    aggregate[op] = (...args) => new AggOp(op, args);
  }
  aggregate.exists = (operand) => {
    validateQueryOperand('exists', operand);
    return new AggOp('exists', [operand]);
  };
  aggregate.cond = (spec) => {
    if (!isPlainObject(spec) || !Object.prototype.hasOwnProperty.call(spec, 'if')
      || !Object.prototype.hasOwnProperty.call(spec, 'then')
      || !Object.prototype.hasOwnProperty.call(spec, 'else')) {
      throw new LocalDatabaseError('$.cond 需要 { if, then, else }');
    }
    return new AggOp('cond', [spec]);
  };
  for (const op of ACCUMULATORS) {
    aggregate[op] = function accumulator(expr) {
      if (arguments.length !== 1 || expr === undefined) {
        throw new LocalDatabaseError(`$.${op} 需要一个表达式`);
      }
      return new AggOp(op, [expr]);
    };
  }
  aggregate.literal = (value) => new AggOp('literal', [value]);

  command.aggregate = expose(aggregate, 'command.aggregate');
  return {
    command: expose(command, 'command'),
    CloudRegExp,
    serverDate
  };
}

module.exports = {
  QUERY_OPS,
  UPDATE_OPS,
  ACCUMULATORS,
  FieldCommand,
  LogicCommand,
  ServerDate,
  CloudRegExp,
  AggOp,
  isFieldCommand,
  isLogicCommand,
  isServerDate,
  isCloudRegExp,
  isAggOp,
  isQueryStyleAgg,
  createCommands
};
