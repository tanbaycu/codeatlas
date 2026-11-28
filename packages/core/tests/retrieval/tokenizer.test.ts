import { describe, expect, it } from 'vitest';
import { tokenizeCode } from '../../src/retrieval/index.js';

describe('tokenizeCode', () => {
  it('tách camelCase, PascalCase, acronym và giữ lại định danh ghép gốc', () => {
    const camel = tokenizeCode('getUserById');
    expect(camel).toEqual(['getuserbyid', 'get', 'user', 'by', 'id']);

    const pascal = tokenizeCode('UserRecord');
    expect(pascal).toEqual(['userrecord', 'user', 'record']);

    const acronym = tokenizeCode('HTTPServerHandler');
    expect(acronym).toEqual(['httpserverhandler', 'http', 'server', 'handler']);
  });

  it('tách snake_case, kebab-case, dấu chấm, dấu gạch chéo và dấu hai chấm', () => {
    const snake = tokenizeCode('format_task_payload');
    expect(snake).toEqual(['format_task_payload', 'format', 'task', 'payload']);

    const kebab = tokenizeCode('my-kebab-case-module');
    expect(kebab).toEqual(['my', 'kebab', 'case', 'module']);

    const qualifiedPath = tokenizeCode('sym:src\\services/worker.py#PipelineWorker.execute');
    expect(qualifiedPath).toContain('sym');
    expect(qualifiedPath).toContain('src');
    expect(qualifiedPath).toContain('services');
    expect(qualifiedPath).toContain('worker');
    expect(qualifiedPath).toContain('py');
    expect(qualifiedPath).toContain('pipelineworker');
    expect(qualifiedPath).toContain('pipeline');
    expect(qualifiedPath).toContain('execute');
  });

  it('lowercase toàn bộ và loại bỏ nhiễu dấu câu đơn ký tự', () => {
    const tokens = tokenizeCode('const x = (a + b) * 2; // _ __ ! ? =>');
    expect(tokens).toEqual(['const', 'x', 'a', 'b', '2']);
    expect(tokens).not.toContain('+');
    expect(tokens).not.toContain(';');
    expect(tokens).not.toContain('_');
    expect(tokens).not.toContain('!');
    expect(tokens).not.toContain('=>');
  });

  it('xử lý chuỗi rỗng và chuỗi chỉ chứa dấu câu', () => {
    expect(tokenizeCode('')).toEqual([]);
    expect(tokenizeCode('   ... --- ___ ::: () {} []   ')).toEqual([]);
  });
});
