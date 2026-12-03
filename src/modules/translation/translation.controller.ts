import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';
import { ResponseTitle } from '../../common/response/api-response';
import { CurrentUser, Public } from '../auth/decorators';
import { DEFAULT_LANGUAGE, LanguageOption, TranslationService } from './translation.service';

export class LanguageDto implements LanguageOption {
  @ApiProperty({ example: 'ar' }) code: string;
  @ApiProperty({ example: 'Arabic' }) name: string;
}

export class TranslateTextsDto {
  @ApiProperty({ type: [String], example: ['Save changes', 'My trips'], maxItems: 1000 })
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(5000, { each: true })
  texts: string[];

  @ApiPropertyOptional({ example: 'ar', description: "Defaults to the user's preferredLanguage" })
  @IsOptional()
  @IsString()
  target?: string;

  @ApiPropertyOptional({ example: 'en', description: 'Omit to auto-detect each text' })
  @IsOptional()
  @IsString()
  source?: string;
}

export class TranslatedTextsDto {
  @ApiProperty({ example: 'ar' }) target: string;
  @ApiProperty({ type: [String] }) translations: string[];
}

@ApiTags('Translation')
@Controller('translation')
export class TranslationController {
  constructor(
    private readonly translation: TranslationService,
  ) {}

  @Public()
  @Get('languages')
  @ApiOperation({ summary: 'Languages the app can be shown in (from the AI translation service)' })
  @ApiOkResponse({ type: [LanguageDto] })
  @ResponseTitle('Languages fetched')
  languages(): Promise<LanguageOption[]> {
    return this.translation.languages();
  }

  @Post('texts')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Translate a batch of texts',
    description:
      'Used by the web app for UI strings and displayed content. Results keep the input order; ' +
      'a text the service cannot translate comes back unchanged.',
  })
  @ApiOkResponse({ type: TranslatedTextsDto })
  @ResponseTitle('Texts translated')
  async translate(
    @CurrentUser('id') userId: number,
    @Body() dto: TranslateTextsDto,
  ): Promise<TranslatedTextsDto> {
    const requested = dto.target ?? (await this.translation.preferredLanguageOf(userId));
    const target = (await this.translation.normalizeLanguage(requested)) ?? null;
    if (!target) throw new BadRequestException(`Unsupported language: ${requested}`);
    if (target === DEFAULT_LANGUAGE && (!dto.source || dto.source === DEFAULT_LANGUAGE)) {
      return { target, translations: dto.texts };
    }
    return { target, translations: await this.translation.translateTexts(dto.texts, target, dto.source) };
  }
}
