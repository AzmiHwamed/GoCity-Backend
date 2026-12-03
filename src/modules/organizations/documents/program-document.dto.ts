import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { ProgramDocumentVisibility } from './organization-program-document.entity';

/** Sent as multipart fields next to the files. Title applies when a single file is uploaded. */
export class UploadProgramDocumentsDto {
  @ApiPropertyOptional({ maxLength: 200, description: 'Defaults to the file name' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;

  @ApiPropertyOptional({ maxLength: 60, example: 'Packing list' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @ApiPropertyOptional({
    enum: ProgramDocumentVisibility,
    default: ProgramDocumentVisibility.PARTICIPANTS,
  })
  @IsOptional()
  @IsEnum(ProgramDocumentVisibility)
  visibility?: ProgramDocumentVisibility;
}

export class UpdateProgramDocumentDto {
  @ApiPropertyOptional({ maxLength: 200 }) @IsOptional() @IsString() @MaxLength(200) title?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(2000) description?:
    string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(60) category?:
    string | null;
  @ApiPropertyOptional({ enum: ProgramDocumentVisibility })
  @IsOptional()
  @IsEnum(ProgramDocumentVisibility)
  visibility?: ProgramDocumentVisibility;
}

export class ReorderProgramDocumentsDto {
  @ApiPropertyOptional({
    type: [Number],
    description: 'Every document id of the program, in the new order',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids: number[];
}
